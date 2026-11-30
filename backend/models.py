"""
Pydantic Data Schemas for VOXRELAY Backend.
Enforces type safety, strict server-side validation, and serialization.
"""

from pydantic import BaseModel, Field, validator
from typing import Optional, Dict, Any


class ReportCreateRequest(BaseModel):
    id: Optional[str] = Field(None, description="Client-specified emergency report ID, e.g. AMB-108-xxx")
    client_message_id: str = Field(..., min_length=1, description="Unique client UUID for idempotency and duplicate prevention")
    original_report: str = Field(..., min_length=1, max_length=20000, description="Verbatim raw emergency report text")
    ambulance_id: Optional[str] = "Ambulance-108 (Rapid Unit)"
    paramedic_name: Optional[str] = "Duty Paramedic"
    hospital_destination: Optional[str] = "City Trauma Apex Command"
    speech_language: Optional[str] = "en-IN"
    speech_provider: Optional[str] = "webspeech"
    is_transcript_edited: Optional[bool] = False
    audio_duration_seconds: Optional[float] = None
    priority: Optional[str] = "URGENT"
    priority_reason: Optional[str] = "Awaiting hospital clinical triage"
    fields: Optional[Dict[str, Any]] = None
    data: Optional[Dict[str, Any]] = None

    @validator("original_report")
    def original_report_must_not_be_blank(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("original_report cannot be blank")
        return v.strip()


class AcknowledgeRequest(BaseModel):
    acknowledged_by: Optional[str] = None
    doctor_name: Optional[str] = None

    def resolved_actor(self) -> str:
        return (self.acknowledged_by or self.doctor_name or "Apex Trauma Physician").strip()


class ReplyRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=4000, description="Clinical directive or reply text from hospital")
    category: Optional[str] = "general"
    acknowledged_by: Optional[str] = None
    doctor_name: Optional[str] = None

    @validator("message")
    def message_must_not_be_blank(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("message cannot be blank")
        return v.strip()

    def resolved_actor(self) -> str:
        return (self.acknowledged_by or self.doctor_name or "Apex Trauma").strip()


class FollowUpRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=4000, description="Paramedic subsequent clinical update text")
    category: Optional[str] = "general"

    @validator("text")
    def text_must_not_be_blank(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("text cannot be blank")
        return v.strip()


class NlpExtractRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=20000, description="Emergency report text to parse")
    language: Optional[str] = "en-IN"
    use_llm: Optional[bool] = False


class TranscriptUpdateRequest(BaseModel):
    transcript: str = Field(..., min_length=1, max_length=20000, description="Edited clinical transcript")
    edited_by: Optional[str] = "Hospital Staff"

    @validator("transcript")
    def transcript_must_not_be_blank(cls, v: str) -> str:
        if not v or not v.strip():
            raise ValueError("transcript cannot be blank")
        return v.strip()


class SpeechTranscribeResponse(BaseModel):
    transcript: str
    language: str
    confidence: Optional[float] = None
    provider: str
    available: bool = True
    normalized_transcript: Optional[str] = None
    is_demo_mode: bool = False
    notes: Optional[str] = None
