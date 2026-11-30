"""
VOXRELAY Server-Side Speech Recognition & Audio Dispatch Service.
Uses the official OpenAI Python SDK (`AsyncOpenAI`) for server-side Whisper transcription
of WAV/audio recordings, preserves all credentials strictly on the backend, validates
uploaded audio (empty payload, format, size, corrupt WAV headers, and digital silence),
and NEVER fabricates transcripts when ASR is unavailable or fails.
"""

from abc import ABC, abstractmethod
import io
import os
import re
import wave
import struct
import logging
import uuid
from typing import AsyncIterator, Dict, Any, Optional, List
import httpx
from openai import (
    AsyncOpenAI,
    AuthenticationError,
    RateLimitError,
    APITimeoutError,
    APIConnectionError,
    BadRequestError,
    APIStatusError,
)

logger = logging.getLogger("voxrelay.speech")

UPLOADS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "uploads"))
os.makedirs(UPLOADS_DIR, exist_ok=True)

SUPPORTED_LANGUAGES: List[str] = ["ta-IN", "en-IN", "hi-IN", "te-IN"]

ALLOWED_AUDIO_MIME_TO_EXT = {
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/wave": ".wav",
    "audio/vnd.wave": ".wav",
    "audio/webm": ".webm",
    "audio/webm;codecs=opus": ".webm",
    "audio/ogg": ".ogg",
    "audio/ogg;codecs=opus": ".ogg",
    "audio/mp4": ".mp4",
    "audio/m4a": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "audio/flac": ".flac",
}

ALLOWED_AUDIO_EXTENSIONS = {".wav", ".webm", ".ogg", ".mp4", ".m4a", ".mp3", ".flac"}


def sanitize_filename(filename: str) -> str:
    """Strips directory components and unsafe characters."""
    base = os.path.basename(filename)
    safe = re.sub(r"[^a-zA-Z0-9_.-]", "_", base)
    if not safe or safe.startswith("."):
        safe = f"audio_{uuid.uuid4().hex[:8]}.wav"
    return safe


def is_supported_audio_upload(filename: str, content_type: str) -> bool:
    """Checks MIME type and extension to reject unsupported non-audio uploads cleanly."""
    clean_mime = (content_type or "").lower().split(";")[0].strip()
    ext = os.path.splitext((filename or "").lower())[1]
    if clean_mime in ALLOWED_AUDIO_MIME_TO_EXT:
        return True
    if (clean_mime == "" or clean_mime == "application/octet-stream") and ext in ALLOWED_AUDIO_EXTENSIONS:
        return True
    if clean_mime.startswith("audio/") and ext in ALLOWED_AUDIO_EXTENSIONS:
        return True
    return False


def analyze_wav_audio(file_bytes: bytes) -> Dict[str, Any]:
    """
    Validates RIFF/WAVE header integrity and checks PCM amplitude so digital silence
    is caught before Whisper inference (preventing Whisper hallucinations on blank audio).
    """
    try:
        with wave.open(io.BytesIO(file_bytes), "rb") as wf:
            channels = wf.getnchannels()
            sample_width = wf.getsampwidth()
            sample_rate = wf.getframerate()
            frame_count = wf.getnframes()

            if channels <= 0 or sample_rate <= 0 or frame_count == 0:
                return {"valid": True, "is_silent": True, "peak": 0.0, "duration": 0.0}

            raw_frames = wf.readframes(min(frame_count, sample_rate * 60))
            duration = frame_count / float(sample_rate)

            max_sample = 0
            if sample_width == 1:
                for b in raw_frames:
                    val = abs(b - 128) / 128.0
                    if val > max_sample:
                        max_sample = val
            elif sample_width == 2:
                count = len(raw_frames) // 2
                if count > 0:
                    samples = struct.unpack(f"<{count}h", raw_frames[: count * 2])
                    peak_int = max((abs(s) for s in samples), default=0)
                    max_sample = peak_int / 32768.0
            elif sample_width == 4:
                count = len(raw_frames) // 4
                if count > 0:
                    samples = struct.unpack(f"<{count}i", raw_frames[: count * 4])
                    peak_int = max((abs(s) for s in samples), default=0)
                    max_sample = peak_int / 2147483648.0
            else:
                # 24-bit or uncommon PCM width: skip amplitude decoding safely
                return {"valid": True, "is_silent": False, "peak": None, "duration": duration}

            return {
                "valid": True,
                "is_silent": max_sample < 0.0015,
                "peak": round(float(max_sample), 5),
                "duration": round(float(duration), 3),
            }
    except (wave.Error, EOFError, struct.error) as exc:
        return {"valid": False, "error": f"Invalid or corrupted WAV file: {exc}"}


def save_uploaded_audio(file_bytes: bytes, filename: str) -> str:
    """Saves raw audio bytes to disk inside UPLOADS_DIR and returns the local file path."""
    safe_name = sanitize_filename(filename)
    dest_path = os.path.abspath(os.path.join(UPLOADS_DIR, safe_name))
    if not dest_path.startswith(UPLOADS_DIR + os.sep):
        raise ValueError("Invalid audio storage path")
    with open(dest_path, "wb") as f:
        f.write(file_bytes)
    return dest_path


def get_audio_path(filename: str) -> Optional[str]:
    """Returns absolute path if audio file safely exists inside UPLOADS_DIR."""
    safe_name = sanitize_filename(filename)
    path = os.path.abspath(os.path.join(UPLOADS_DIR, safe_name))
    if not path.startswith(UPLOADS_DIR + os.sep):
        return None
    return path if os.path.exists(path) else None


class BaseAsrAdapter(ABC):
    """Provider-independent interface for backend speech recognition adapters."""

    adapter_id: str
    display_name: str
    supports_streaming: bool = False
    supports_batch: bool = True

    @abstractmethod
    def is_enabled(self) -> bool:
        """Whether this adapter is administratively enabled on the backend."""

    @abstractmethod
    def is_configured(self) -> bool:
        """Whether required backend credentials/endpoints are present."""

    @abstractmethod
    def health(self) -> Dict[str, Any]:
        """Non-secret diagnostic metadata safe to expose via /api/speech/health."""

    @abstractmethod
    async def transcribe_batch(
        self,
        file_bytes: bytes,
        language: str,
        filename: str = "audio.wav",
        content_type: str = "audio/wav",
    ) -> Dict[str, Any]:
        """Transcribes complete recorded audio bytes (WAV/WebM/etc.)."""

    async def transcribe_stream(
        self,
        _audio_chunks: AsyncIterator[bytes],
        language: str,
        sample_rate_hz: int = 16000,
    ) -> AsyncIterator[Dict[str, Any]]:
        yield {
            "type": "error",
            "text": "",
            "language": language,
            "sample_rate_hz": sample_rate_hz,
            "provider": self.adapter_id,
            "available": False,
            "notes": f"Streaming transcription is not active on adapter '{self.adapter_id}'.",
        }


class OpenAIWhisperAdapter(BaseAsrAdapter):
    adapter_id = "openai_whisper"
    display_name = "OpenAI Whisper API (Official SDK)"
    supports_streaming = False
    supports_batch = True

    def is_enabled(self) -> bool:
        return bool(os.environ.get("OPENAI_API_KEY", "").strip())

    def is_configured(self) -> bool:
        return self.is_enabled()

    def _get_model(self) -> str:
        return os.environ.get("OPENAI_TRANSCRIBE_MODEL", "whisper-1").strip() or "whisper-1"

    def health(self) -> Dict[str, Any]:
        configured = self.is_configured()
        return {
            "id": self.adapter_id,
            "name": self.display_name,
            "enabled": configured,
            "configured": configured,
            "model": self._get_model(),
            "status": "ready" if configured else "unconfigured",
            "supports_streaming": self.supports_streaming,
            "supports_batch": self.supports_batch,
            "notes": (
                f"Ready via backend OPENAI_API_KEY (model={self._get_model()})."
                if configured
                else "Set OPENAI_API_KEY in backend environment (.env) to enable OpenAI Whisper transcription."
            ),
        }

    async def transcribe_batch(
        self,
        file_bytes: bytes,
        language: str,
        filename: str = "audio.wav",
        content_type: str = "audio/wav",
    ) -> Dict[str, Any]:
        api_key = os.environ.get("OPENAI_API_KEY", "").strip()
        if not api_key:
            return {
                "status_code": 503,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": False,
                "is_demo_mode": False,
                "notes": "OPENAI_API_KEY is not configured on backend.",
            }

        model_name = self._get_model()
        lang_code = (language or "en").split("-")[0].lower()
        # Pass ISO-639-1 language hint for supported locales so short clinical clips stay in script
        kwargs: Dict[str, Any] = {
            "model": model_name,
            "file": (sanitize_filename(filename), file_bytes, content_type),
            "temperature": 0,
        }
        if lang_code in {"ta", "en", "hi", "te"}:
            kwargs["language"] = lang_code

        client = AsyncOpenAI(api_key=api_key, timeout=30.0)
        try:
            response = await client.audio.transcriptions.create(**kwargs)
            transcript_text = (getattr(response, "text", None) or "").strip()
            return {
                "status_code": 200,
                "transcript": transcript_text,
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "model": model_name,
                "available": True,
                "is_demo_mode": False,
                "notes": (
                    f"Transcribed via OpenAI ({model_name})."
                    if transcript_text
                    else f"OpenAI ({model_name}) processed the audio but detected no intelligible speech."
                ),
            }
        except AuthenticationError:
            logger.error("OpenAI authentication failed (invalid or revoked OPENAI_API_KEY).")
            return {
                "status_code": 401,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": False,
                "is_demo_mode": False,
                "error_code": "openai_auth_error",
                "notes": "OpenAI authentication failed. Verify OPENAI_API_KEY on the backend server.",
            }
        except RateLimitError as exc:
            err_body = getattr(exc, "body", None)
            err_code_str = ""
            err_type_str = ""
            if isinstance(err_body, dict):
                err_code_str = str(err_body.get("code") or "").lower()
                err_type_str = str(err_body.get("type") or "").lower()
            err_msg_str = str(exc).lower()

            is_quota_exhausted = (
                "insufficient_quota" in err_type_str
                or "insufficient_quota" in err_code_str
                or "credit_balance_exhausted" in err_code_str
                or "insufficient_quota" in err_msg_str
                or "no credits remaining" in err_msg_str
            )

            if is_quota_exhausted:
                logger.warning("OpenAI transcription quota exhausted (insufficient_quota / HTTP 429).")
                return {
                    "status_code": 429,
                    "transcript": "",
                    "language": language,
                    "confidence": None,
                    "provider": self.adapter_id,
                    "available": False,
                    "quota_exhausted": True,
                    "is_demo_mode": False,
                    "error_code": "openai_insufficient_quota",
                    "notes": "OpenAI API credits exhausted (insufficient_quota). Use free Browser Web Speech or add billing credits; recorded audio is preserved safely.",
                }

            logger.warning("OpenAI transcription rate limit hit (HTTP 429).")
            return {
                "status_code": 429,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": True,
                "quota_exhausted": False,
                "is_demo_mode": False,
                "error_code": "openai_rate_limit",
                "notes": "OpenAI API rate limit reached temporarily. Retry shortly or use free Browser Web Speech; recorded audio is preserved safely.",
            }
        except APITimeoutError:
            logger.warning("OpenAI transcription timed out after 30s.")
            return {
                "status_code": 504,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": True,
                "is_demo_mode": False,
                "error_code": "openai_timeout",
                "notes": "OpenAI transcription request timed out. Recorded audio is preserved safely.",
            }
        except APIConnectionError:
            logger.warning("OpenAI transcription network connection failed.")
            return {
                "status_code": 502,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": True,
                "is_demo_mode": False,
                "error_code": "openai_connection_error",
                "notes": "Could not reach OpenAI transcription servers. Recorded audio is preserved safely.",
            }
        except BadRequestError as exc:
            logger.warning("OpenAI rejected uploaded audio payload (%s).", exc.status_code)
            return {
                "status_code": 400,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": True,
                "is_demo_mode": False,
                "error_code": "openai_bad_request",
                "notes": "Audio payload was rejected by OpenAI transcription API (check format/duration).",
            }
        except APIStatusError as exc:
            logger.error("OpenAI API returned HTTP status %s.", exc.status_code)
            return {
                "status_code": 502,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": True,
                "is_demo_mode": False,
                "error_code": f"openai_status_{exc.status_code}",
                "notes": f"OpenAI speech service returned error HTTP {exc.status_code}. Recorded audio is preserved.",
            }
        except Exception as exc:
            logger.error("Unexpected OpenAI transcription failure: %s", type(exc).__name__)
            return {
                "status_code": 502,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": True,
                "is_demo_mode": False,
                "error_code": "openai_unexpected_error",
                "notes": "Unexpected backend error while running OpenAI transcription. Recorded audio is preserved.",
            }


class BhashiniUlcaAdapter(BaseAsrAdapter):
    adapter_id = "bhashini_ulca"
    display_name = "Bhashini ULCA ASR"
    supports_streaming = False
    supports_batch = True

    def is_enabled(self) -> bool:
        return bool(os.environ.get("BHASHINI_API_KEY", "").strip())

    def is_configured(self) -> bool:
        return bool(
            os.environ.get("BHASHINI_API_KEY", "").strip()
            and os.environ.get("BHASHINI_ASR_URL", "").strip()
        )

    def health(self) -> Dict[str, Any]:
        configured = self.is_configured()
        return {
            "id": self.adapter_id,
            "name": self.display_name,
            "enabled": self.is_enabled(),
            "configured": configured,
            "status": "ready" if configured else "unconfigured",
            "supports_streaming": self.supports_streaming,
            "supports_batch": self.supports_batch,
            "notes": (
                "Ready via BHASHINI_API_KEY + BHASHINI_ASR_URL."
                if configured
                else "Set BHASHINI_API_KEY and BHASHINI_ASR_URL in backend environment to enable."
            ),
        }

    async def transcribe_batch(
        self,
        file_bytes: bytes,
        language: str,
        filename: str = "audio.wav",
        content_type: str = "audio/wav",
    ) -> Dict[str, Any]:
        api_key = os.environ.get("BHASHINI_API_KEY", "").strip()
        bhashini_url = os.environ.get("BHASHINI_ASR_URL", "").strip()
        if not (api_key and bhashini_url):
            return {
                "status_code": 503,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": False,
                "is_demo_mode": False,
                "notes": "BHASHINI_API_KEY / BHASHINI_ASR_URL not configured on backend.",
            }
        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                resp = await client.post(
                    bhashini_url,
                    headers={"Authorization": api_key},
                    data={"language": language},
                    files={"audio": (sanitize_filename(filename), file_bytes, content_type)},
                )
                resp.raise_for_status()
                payload = resp.json()
                return {
                    "status_code": 200,
                    "transcript": (payload.get("transcript") or payload.get("text") or "").strip(),
                    "language": language,
                    "confidence": payload.get("confidence"),
                    "provider": self.adapter_id,
                    "available": True,
                    "is_demo_mode": False,
                    "notes": "Transcribed via Bhashini ASR endpoint.",
                }
        except httpx.TimeoutException:
            return {
                "status_code": 504,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": True,
                "is_demo_mode": False,
                "error_code": "bhashini_timeout",
                "notes": "Bhashini ASR request timed out.",
            }
        except Exception:
            return {
                "status_code": 502,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": self.adapter_id,
                "available": True,
                "is_demo_mode": False,
                "error_code": "bhashini_error",
                "notes": "Failed to transcribe via Bhashini ASR endpoint.",
            }


class WisprOfficialAdapter(BaseAsrAdapter):
    """
    Disabled architectural placeholder for a future official Wispr Voice Interface API integration.
    Does not contain unofficial endpoints or depend on Wispr Flow desktop software.
    """

    adapter_id = "wispr_api"
    display_name = "Wispr Voice Interface API"
    supports_streaming = True
    supports_batch = True

    def is_enabled(self) -> bool:
        return os.environ.get("WISPR_API_ENABLED", "").strip().lower() in {"1", "true", "yes"}

    def is_configured(self) -> bool:
        return bool(
            self.is_enabled()
            and os.environ.get("WISPR_API_KEY", "").strip()
            and os.environ.get("WISPR_API_BASE_URL", "").strip()
        )

    def health(self) -> Dict[str, Any]:
        enabled = self.is_enabled()
        configured = self.is_configured()
        return {
            "id": self.adapter_id,
            "name": self.display_name,
            "enabled": enabled,
            "configured": configured,
            "status": "configured_pending_driver" if configured else "disabled_placeholder",
            "supports_streaming": self.supports_streaming,
            "supports_batch": self.supports_batch,
            "notes": (
                "Placeholder adapter awaiting official Wispr Voice Interface API developer access, endpoint schema, and backend credentials (WISPR_API_ENABLED, WISPR_API_KEY, WISPR_API_BASE_URL)."
            ),
        }

    async def transcribe_batch(
        self,
        file_bytes: bytes,
        language: str,
        filename: str = "audio.wav",
        content_type: str = "audio/wav",
    ) -> Dict[str, Any]:
        return {
            "status_code": 503,
            "transcript": "",
            "language": language,
            "confidence": None,
            "provider": self.adapter_id,
            "available": False,
            "is_demo_mode": False,
            "notes": (
                "Wispr Voice Interface API is a disabled placeholder. No official Wispr developer access or endpoint "
                "specification is connected. Captured audio remains safely preserved in WAV format."
            ),
        }


_ADAPTERS: Dict[str, BaseAsrAdapter] = {
    "openai_whisper": OpenAIWhisperAdapter(),
    "bhashini_ulca": BhashiniUlcaAdapter(),
    "wispr_api": WisprOfficialAdapter(),
}


def check_speech_service_health() -> Dict[str, Any]:
    """Returns availability and non-secret capability status of all backend ASR adapters."""
    providers = {key: adapter.health() for key, adapter in _ADAPTERS.items()}

    openai_ready = _ADAPTERS["openai_whisper"].is_configured()
    bhashini_ready = _ADAPTERS["bhashini_ulca"].is_configured()
    wispr_ready = _ADAPTERS["wispr_api"].is_configured()
    has_credentials = openai_ready or bhashini_ready or wispr_ready

    active_backend = (
        "openai_whisper"
        if openai_ready
        else "bhashini_ulca"
        if bhashini_ready
        else "wispr_api"
        if wispr_ready
        else "none"
    )

    return {
        "status": "online" if has_credentials else "unconfigured",
        "has_external_credentials": has_credentials,
        "active_backend": active_backend,
        "supported_languages": SUPPORTED_LANGUAGES,
        "providers": providers,
        "disclaimer": (
            f"Connected to configured server-side OpenAI/Cloud ASR ({active_backend})."
            if has_credentials
            else "No external server-side ASR credentials configured (OPENAI_API_KEY / BHASHINI_API_KEY; Wispr API disabled placeholder). Set OPENAI_API_KEY on backend to enable Whisper transcription."
        ),
    }


async def transcribe_audio_service(
    file_bytes: Optional[bytes] = None,
    file_path: Optional[str] = None,
    language: str = "en-IN",
    demo_mode: bool = False,
    preferred_provider: Optional[str] = None,
    filename: str = "audio.wav",
    content_type: str = "audio/wav",
) -> Dict[str, Any]:
    """
    Validates audio bytes and transcribes via OpenAI Whisper (official SDK) or Bhashini ASR
    without ever fabricating transcripts on error, silence, or missing credentials.
    """
    temp_created_path: Optional[str] = None
    try:
        if file_bytes and not file_path:
            ext = ALLOWED_AUDIO_MIME_TO_EXT.get((content_type or "").lower().split(";")[0].strip(), ".wav")
            temp_name = f"temp_transcribe_{uuid.uuid4().hex[:8]}{ext}"
            temp_created_path = save_uploaded_audio(file_bytes, temp_name)
            file_path = temp_created_path
        elif file_path and not file_bytes and os.path.exists(file_path):
            with open(file_path, "rb") as f:
                file_bytes = f.read()

        if preferred_provider == "wispr_api":
            return await _ADAPTERS["wispr_api"].transcribe_batch(
                file_bytes or b"", language, filename=filename, content_type=content_type
            )

        if demo_mode:
            sample_text = (
                "45 வயது ஆண் நோயாளி. ரோடு ஆக்சிடென்ட். BP 80/50. பல்ஸ் 110. இன்னும் 8 நிமிடத்தில் மருத்துவமனைக்கு வருகிறோம்."
                if language == "ta-IN"
                else "35 साल का पुरुष, सड़क दुर्घटना, बीपी 80/50, पल्स 110, tourniquet लगाया है, ईटीए 12 मिनट।"
                if language == "hi-IN"
                else "45 సంవత్సరాల పురుషుడు, యాక్సిడెంట్ కేసు, BP 80/50, పల్స్ 110, 8 నిమిషాల్లో చేరుకుంటున్నాము."
                if language == "te-IN"
                else "45 year old male accident case BP 80 over 50 pulse 110 oxygen 92 we are reaching in 8 minutes"
            )
            return {
                "status_code": 200,
                "transcript": sample_text,
                "language": language,
                "confidence": None,
                "provider": "voxrelay_demo_sample",
                "available": True,
                "is_demo_mode": True,
                "notes": "DEMO MODE ONLY: Synthetic sample transcript returned as explicitly requested.",
            }

        openai_configured = _ADAPTERS["openai_whisper"].is_configured()
        bhashini_configured = _ADAPTERS["bhashini_ulca"].is_configured()

        if not (openai_configured or bhashini_configured):
            return {
                "status_code": 503,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": "none",
                "available": False,
                "is_demo_mode": False,
                "error_code": "asr_unconfigured",
                "notes": (
                    "Server-side ASR credentials (OPENAI_API_KEY) are not configured on the backend. "
                    "Your recorded WAV audio is preserved locally and can be played back or transcribed manually."
                ),
            }

        if not file_bytes:
            return {
                "status_code": 400,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": "none",
                "available": True,
                "is_demo_mode": False,
                "error_code": "empty_audio",
                "notes": "Empty audio recording received.",
            }

        if not is_supported_audio_upload(filename, content_type):
            return {
                "status_code": 415,
                "transcript": "",
                "language": language,
                "confidence": None,
                "provider": "none",
                "available": True,
                "is_demo_mode": False,
                "error_code": "unsupported_format",
                "notes": f"Unsupported audio format ({content_type or filename}). Upload WAV, WebM, OGG, MP4/M4A, MP3, or FLAC.",
            }

        # Validate WAV RIFF/PCM integrity and guard against silent recordings before API billing/hallucination
        clean_mime = (content_type or "").lower().split(";")[0].strip()
        is_wav = clean_mime in {"audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"} or filename.lower().endswith(".wav")
        if is_wav:
            wav_info = analyze_wav_audio(file_bytes)
            if not wav_info.get("valid", False):
                return {
                    "status_code": 400,
                    "transcript": "",
                    "language": language,
                    "confidence": None,
                    "provider": "none",
                    "available": True,
                    "is_demo_mode": False,
                    "error_code": "invalid_wav",
                    "notes": wav_info.get("error", "Invalid WAV audio data."),
                }
            if wav_info.get("is_silent"):
                return {
                    "status_code": 422,
                    "transcript": "",
                    "language": language,
                    "confidence": None,
                    "provider": "none",
                    "available": True,
                    "is_silent": True,
                    "is_demo_mode": False,
                    "error_code": "silent_audio",
                    "notes": "Uploaded WAV audio contains digital silence (no voice signal detected). Skipping Whisper call to avoid phantom output.",
                }

        if openai_configured:
            logger.info("Routing %s (%d bytes) to OpenAI Whisper ASR for language %s", sanitize_filename(filename), len(file_bytes), language)
            return await _ADAPTERS["openai_whisper"].transcribe_batch(
                file_bytes, language, filename=filename, content_type=content_type
            )

        logger.info("Routing %s (%d bytes) to Bhashini ASR for language %s", sanitize_filename(filename), len(file_bytes), language)
        return await _ADAPTERS["bhashini_ulca"].transcribe_batch(
            file_bytes, language, filename=filename, content_type=content_type
        )
    finally:
        if temp_created_path and os.path.exists(temp_created_path):
            try:
                os.remove(temp_created_path)
            except OSError:
                pass
