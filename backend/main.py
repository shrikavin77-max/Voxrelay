"""
VOXRELAY FastAPI Backend.
Every Second. Every Voice. Connected.

Provides WebSocket real-time telemetry, REST fallback endpoints,
SQLite persistence, audio dispatch, clinical NLP extraction, and optional SPA static serving.
"""

from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File, Form, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
import os
import json
import logging
from datetime import datetime
from typing import Optional, List

try:
    from dotenv import load_dotenv
    _root_env_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".env"))
    load_dotenv(dotenv_path=_root_env_path)
except ImportError:
    pass

from .database import (
    init_db,
    save_report_with_status,
    get_report_by_id,
    get_all_reports,
    acknowledge_report,
    add_reply,
    add_update,
    update_audio_file,
    update_report_transcript,
)
from .models import (
    ReportCreateRequest,
    AcknowledgeRequest,
    ReplyRequest,
    FollowUpRequest,
    NlpExtractRequest,
    TranscriptUpdateRequest,
)
from .nlp_service import extract_clinical_entities, parse_report_hybrid
from .websocket_manager import ws_manager
from .speech_service import (
    save_uploaded_audio,
    get_audio_path,
    transcribe_audio_service,
    check_speech_service_health,
    sanitize_filename,
    ALLOWED_AUDIO_MIME_TO_EXT,
)

# Setup logging (avoid logging patient PHI in info logs)
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("voxrelay.api")

MAX_AUDIO_BYTES = 25 * 1024 * 1024  # 25 MB limit

app = FastAPI(
    title="VOXRELAY Emergency Telemetry API",
    description="High-speed, voice-first ambulance-to-hospital telemetry protocol",
    version="2.1.0",
)

# Configure CORS from environment variable; default open for local/hackathon LAN demos without cookie credentials
cors_env = os.environ.get("CORS_ALLOWED_ORIGINS", "*").strip()
allowed_origins = [o.strip() for o in cors_env.split(",") if o.strip()] if cors_env != "*" else ["*"]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=(allowed_origins != ["*"]),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def on_startup():
    init_db()
    logger.info("VOXRELAY database initialized successfully.")


# ---------------------------------------------------------------------------
# 1. HEALTH & METRICS
# ---------------------------------------------------------------------------
@app.get("/api/health")
async def health_check():
    stats = ws_manager.get_stats()
    return {
        "status": "healthy",
        "service": "VOXRELAY Telemetry Server",
        "version": "2.1.0",
        "timestamp": datetime.utcnow().isoformat() + "Z",
        "active_sockets": stats,
    }


# ---------------------------------------------------------------------------
# 2. EMERGENCY REPORTS (REST API & FALLBACK)
# ---------------------------------------------------------------------------
@app.get("/api/reports")
async def list_reports():
    """Returns all emergency cases, ordered newest first."""
    reports = get_all_reports()
    return {"reports": reports, "count": len(reports)}


@app.get("/api/reports/{report_id}")
async def get_report(report_id: str):
    """Fetches details for a single emergency case."""
    report = get_report_by_id(report_id)
    if not report:
        raise HTTPException(status_code=404, detail=f"Case {report_id} not found")
    return report


@app.post("/api/reports")
async def create_emergency_report(req: ReportCreateRequest):
    """
    Submits an emergency report from an ambulance unit.
    - Idempotent via client_message_id (prevents duplicate submissions & duplicate broadcasts).
    - Persists report to SQLite.
    - Broadcasts REPORT_CREATED to hospital terminals via WebSocket when newly created.
    """
    try:
        report_data = req.dict()

        if not report_data.get("fields") or not report_data.get("data"):
            extracted = extract_clinical_entities(req.original_report)
            report_data["fields"] = report_data.get("fields") or extracted["fields"]
            report_data["data"] = report_data.get("data") or extracted["data"]
            report_data["priority"] = report_data.get("priority") or extracted["priority"]
            report_data["priority_reason"] = report_data.get("priority_reason") or extracted["priority_reason"]

        report_data["status"] = "SENT_TO_SERVER"

        saved, created = save_report_with_status(report_data)

        if created:
            await ws_manager.broadcast("REPORT_CREATED", saved, target_role="hospital")

        hospital_count = ws_manager.get_stats().get("hospital_consoles", 0)
        delivery_state = "RECEIVED_BY_HOSPITAL" if hospital_count > 0 else "SENT_TO_SERVER"

        return {
            "success": True,
            "created": created,
            "already_existed": not created,
            "report": saved,
            "delivery_state": delivery_state,
            "hospital_consoles_online": hospital_count,
        }
    except Exception as e:
        logger.error("Error creating emergency report: %s", type(e).__name__, exc_info=True)
        raise HTTPException(status_code=500, detail="Failed to store emergency report")


@app.post("/api/reports/batch-sync")
async def batch_sync_outbox(reports: List[ReportCreateRequest]):
    """
    Durable Outbox Burst Sync Endpoint.
    Synchronizes offline reports recorded while disconnected without creating duplicates.
    """
    synced = []
    newly_created = 0
    for r in reports:
        report_data = r.dict()
        if not report_data.get("fields") or not report_data.get("data"):
            extracted = extract_clinical_entities(r.original_report)
            report_data["fields"] = report_data.get("fields") or extracted["fields"]
            report_data["data"] = report_data.get("data") or extracted["data"]
            report_data["priority"] = report_data.get("priority") or extracted["priority"]
            report_data["priority_reason"] = report_data.get("priority_reason") or extracted["priority_reason"]

        report_data["status"] = "SENT_TO_SERVER"
        saved, created = save_report_with_status(report_data)
        synced.append(saved)
        if created:
            newly_created += 1
            await ws_manager.broadcast("REPORT_CREATED", saved, target_role="hospital")

    return {"synced_count": len(synced), "newly_created": newly_created, "reports": synced}


@app.post("/api/reports/{report_id}/acknowledge")
async def acknowledge_case(report_id: str, req: AcknowledgeRequest):
    """
    Hospital clinical acknowledgment.
    Marks case as ACKNOWLEDGED and notifies all connected units.
    """
    actor = req.resolved_actor()
    updated = acknowledge_report(report_id, actor)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Case {report_id} not found")

    await ws_manager.broadcast("REPORT_ACKNOWLEDGED", {
        "reportId": report_id,
        "acknowledgedBy": actor,
        "acknowledgedAt": updated.get("acknowledgedAt"),
        "report": updated,
    })

    return {"success": True, "report": updated}


@app.post("/api/reports/{report_id}/reply")
async def send_hospital_reply(report_id: str, req: ReplyRequest):
    """
    Sends a clinical directive or query from receiving hospital to ambulance.
    """
    actor = req.resolved_actor()
    reply = add_reply(
        report_id=report_id,
        message=req.message,
        category=req.category or "general",
        acknowledged_by=actor,
    )
    if not reply:
        raise HTTPException(status_code=404, detail=f"Case {report_id} not found")

    await ws_manager.broadcast("HOSPITAL_DIRECTIVE", reply)
    return {"success": True, "reply": reply}


@app.post("/api/reports/{report_id}/updates")
async def send_paramedic_follow_up(report_id: str, req: FollowUpRequest):
    """
    Paramedic transmits delta follow-up update (e.g. 'pulse 120, oxygen stable').
    """
    upd = add_update(report_id, req.text, req.category or "general")
    if not upd:
        raise HTTPException(status_code=404, detail=f"Case {report_id} not found")

    await ws_manager.broadcast("PARAMEDIC_UPDATE", upd)
    return {"success": True, "update": upd}


@app.patch("/api/reports/{report_id}/transcript")
async def update_case_transcript(report_id: str, req: TranscriptUpdateRequest):
    """
    Updates the editable clinical transcript for a case while preserving the original
    verbatim paramedic transcript and voice recording.
    """
    updated = update_report_transcript(report_id, req.transcript)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Case {report_id} not found")

    await ws_manager.broadcast("TRANSCRIPT_UPDATED", {
        "reportId": report_id,
        "editedTranscript": updated.get("editedTranscript"),
        "editedBy": req.edited_by,
        "report": updated,
    })
    return {"success": True, "report": updated}


@app.post("/api/reports/{report_id}/audio")
async def upload_case_audio(
    report_id: str,
    audio_file: UploadFile = File(...),
    duration_seconds: Optional[float] = Form(None),
):
    """
    Uploads and attaches paramedic recorded voice note.
    Validates case existence, payload size, and audio format.
    """
    existing = get_report_by_id(report_id)
    if not existing:
        raise HTTPException(status_code=404, detail=f"Case {report_id} not found")

    file_bytes = await audio_file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Empty audio recording cannot be attached")
    if len(file_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio file exceeds 25 MB limit")

    content_type = (audio_file.content_type or "audio/webm").lower().split(";")[0].strip()
    if not content_type.startswith("audio/") and content_type != "application/octet-stream":
        raise HTTPException(status_code=400, detail=f"Invalid audio MIME type: {content_type}")

    ext = ALLOWED_AUDIO_MIME_TO_EXT.get(content_type, ".webm")
    safe_id = sanitize_filename(report_id).replace(".", "_")
    filename = f"{safe_id}_audio{ext}"
    save_uploaded_audio(file_bytes, filename)

    updated = update_audio_file(report_id, filename, duration_seconds, content_type)
    audio_url = f"/api/reports/{report_id}/audio"

    await ws_manager.broadcast("AUDIO_ATTACHED", {
        "reportId": report_id,
        "audioUrl": audio_url,
        "durationSeconds": duration_seconds,
        "mimeType": content_type,
    })

    return {"success": True, "audio_url": audio_url, "report": updated}


@app.get("/api/reports/{report_id}/audio")
async def get_case_audio(report_id: str):
    """Streams stored voice note audio file with accurate MIME type."""
    rep = get_report_by_id(report_id)
    if not rep or not rep.get("audio_filename"):
        raise HTTPException(status_code=404, detail="Audio not found for this case")

    path = get_audio_path(rep["audio_filename"])
    if not path or not os.path.exists(path):
        raise HTTPException(status_code=404, detail="Audio file missing from storage")

    media_type = rep.get("audioMimeType") or "audio/webm"
    return FileResponse(path, media_type=media_type, filename=rep["audio_filename"])


# ---------------------------------------------------------------------------
# 2.5 SPEECH RECOGNITION & ASR TRANSCRIBE ENDPOINTS
# ---------------------------------------------------------------------------
@app.get("/api/speech/health")
async def speech_service_health():
    """Returns connectivity and availability status of backend speech ASR services."""
    return check_speech_service_health()


@app.post("/api/speech/transcribe")
async def transcribe_audio_endpoint(
    audio_file: UploadFile = File(...),
    language: str = Form("ta-IN"),
    demo_mode: bool = Form(False),
    provider: Optional[str] = Form(None),
):
    """
    Transcribes emergency WAV/audio recording via configured OpenAI Whisper (official SDK)
    or Bhashini ASR. Never fabricates transcripts; returns explicit HTTP status codes on errors.
    """
    file_bytes = await audio_file.read()
    if not file_bytes:
        raise HTTPException(status_code=400, detail="Empty audio payload received")
    if len(file_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio payload exceeds 25 MB limit")

    result = await transcribe_audio_service(
        file_bytes=file_bytes,
        language=language,
        demo_mode=demo_mode,
        preferred_provider=provider,
        filename=audio_file.filename or "audio.wav",
        content_type=audio_file.content_type or "audio/wav",
    )
    status_code = int(result.pop("status_code", 200 if result.get("available", False) else 503))
    if status_code != 200:
        return JSONResponse(status_code=status_code, content=result)
    return result


# ---------------------------------------------------------------------------
# 3. CLINICAL NLP EXTRACTION (DETERMINISTIC SAFETY ENGINE)
# ---------------------------------------------------------------------------
@app.post("/api/nlp/extract")
async def extract_nlp(req: NlpExtractRequest):
    """
    Extracts structured emergency vitals with verification states:
    CONFIRMED, UNVERIFIED, MISSING, CORRECTED.
    Strictly forbids inventing numbers.
    """
    result = await parse_report_hybrid(req.text, req.language, req.use_llm or False)
    return result


# ---------------------------------------------------------------------------
# 4. WEBSOCKET REAL-TIME ENDPOINT
# ---------------------------------------------------------------------------
@app.websocket("/ws/telemetry")
async def websocket_telemetry_endpoint(
    websocket: WebSocket,
    role: str = Query("general"),
    device_id: str = Query("unknown"),
):
    """
    Full-duplex WebSocket channel connecting ambulance mobile units and hospital terminals.
    Handles live streaming of reports, acknowledgments, hospital directives, and heartbeats.
    """
    await ws_manager.connect(websocket, role=role, device_id=device_id)

    await ws_manager.send_personal(websocket, "CONNECTION_ESTABLISHED", {
        "role": role,
        "deviceId": device_id,
        "serverTime": datetime.utcnow().isoformat() + "Z",
        "stats": ws_manager.get_stats(),
    })

    try:
        while True:
            data_text = await websocket.receive_text()
            try:
                msg = json.loads(data_text)
                msg_type = msg.get("type")
                payload = msg.get("payload", {}) or {}

                if msg_type == "PING":
                    await ws_manager.send_personal(websocket, "PONG", {"received": datetime.utcnow().isoformat() + "Z"})

                elif msg_type == "SUBMIT_REPORT":
                    raw_text = (payload.get("original_report") or "").strip()
                    if not raw_text:
                        await ws_manager.send_personal(websocket, "ERROR", {"message": "original_report cannot be empty"})
                        continue

                    if not payload.get("fields") or not payload.get("data"):
                        extracted = extract_clinical_entities(raw_text)
                        payload["fields"] = payload.get("fields") or extracted["fields"]
                        payload["data"] = payload.get("data") or extracted["data"]
                        payload["priority"] = payload.get("priority") or extracted["priority"]
                        payload["priority_reason"] = payload.get("priority_reason") or extracted["priority_reason"]

                    payload["status"] = "SENT_TO_SERVER"
                    saved, created = save_report_with_status(payload)
                    if created:
                        await ws_manager.broadcast("REPORT_CREATED", saved, target_role="hospital")

                    await ws_manager.send_personal(websocket, "REPORT_DELIVERY_RECEIPT", {
                        "reportId": saved["id"],
                        "clientMessageId": saved.get("clientMessageId"),
                        "status": "RECEIVED_BY_HOSPITAL" if ws_manager.get_stats().get("hospital_consoles", 0) > 0 else "SENT_TO_SERVER",
                        "report": saved,
                    })

                elif msg_type == "ACKNOWLEDGE_REPORT":
                    report_id = payload.get("reportId")
                    ack_by = payload.get("acknowledgedBy", "Apex Trauma Physician")
                    updated = acknowledge_report(report_id, ack_by) if report_id else None
                    if updated:
                        await ws_manager.broadcast("REPORT_ACKNOWLEDGED", {
                            "reportId": report_id,
                            "acknowledgedBy": ack_by,
                            "acknowledgedAt": updated.get("acknowledgedAt"),
                            "report": updated,
                        })

                elif msg_type == "HOSPITAL_REPLY":
                    report_id = payload.get("reportId")
                    message = (payload.get("message") or "").strip()
                    if report_id and message:
                        reply = add_reply(
                            report_id=report_id,
                            message=message,
                            category=payload.get("category", "general"),
                            acknowledged_by=payload.get("acknowledgedBy", "Apex Trauma"),
                        )
                        if reply:
                            await ws_manager.broadcast("HOSPITAL_DIRECTIVE", reply)

                elif msg_type == "PARAMEDIC_UPDATE":
                    report_id = payload.get("reportId")
                    text = (payload.get("text") or "").strip()
                    if report_id and text:
                        upd = add_update(report_id, text, payload.get("category", "general"))
                        if upd:
                            await ws_manager.broadcast("PARAMEDIC_UPDATE", upd)

            except json.JSONDecodeError:
                logger.warning("Received invalid JSON over WebSocket")
    except WebSocketDisconnect:
        await ws_manager.disconnect(websocket)
    except Exception as e:
        logger.error("WebSocket error: %s", type(e).__name__, exc_info=True)
        await ws_manager.disconnect(websocket)


# ---------------------------------------------------------------------------
# 5. PRODUCTION STATIC FRONTEND SERVING (when `npm run build` dist/ exists)
# ---------------------------------------------------------------------------
DIST_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "dist"))
ASSETS_DIR = os.path.join(DIST_DIR, "assets")
if os.path.isdir(DIST_DIR) and os.path.isfile(os.path.join(DIST_DIR, "index.html")):
    if os.path.isdir(ASSETS_DIR):
        app.mount("/assets", StaticFiles(directory=ASSETS_DIR), name="assets")
        app.mount("/Voxrelay/assets", StaticFiles(directory=ASSETS_DIR), name="pages-assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path.startswith("ws/"):
            raise HTTPException(status_code=404, detail="Endpoint not found")
        rel_path = full_path[len("Voxrelay/"):] if full_path.startswith("Voxrelay/") else full_path
        candidate = os.path.abspath(os.path.join(DIST_DIR, rel_path))
        if rel_path and candidate.startswith(DIST_DIR + os.sep) and os.path.isfile(candidate):
            return FileResponse(candidate)
        return FileResponse(os.path.join(DIST_DIR, "index.html"))
