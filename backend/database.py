"""
Persistent SQLite Database Engine for VOXRELAY.
Stores emergency telemetry reports, subsequent clinical updates, hospital replies,
and delivery logs with atomic transactions and duplicate prevention.
"""

import sqlite3
import json
import os
from datetime import datetime
from typing import Dict, Any, List, Optional, Tuple

DB_PATH = os.path.join(os.path.dirname(__file__), "voxrelay.db")


def get_db_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("PRAGMA journal_mode = WAL")

    # 1. Reports table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS reports (
        id TEXT PRIMARY KEY,
        client_message_id TEXT UNIQUE,
        ambulance_id TEXT NOT NULL,
        paramedic_name TEXT,
        hospital_destination TEXT,
        original_report TEXT NOT NULL,
        speech_language TEXT DEFAULT 'en-IN',
        speech_provider TEXT DEFAULT 'webspeech',
        is_transcript_edited INTEGER DEFAULT 0,
        audio_filename TEXT,
        audio_mime_type TEXT,
        audio_duration_seconds REAL,
        status TEXT NOT NULL,
        priority TEXT DEFAULT 'URGENT',
        priority_reason TEXT,
        fields_json TEXT,
        data_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        acknowledged_at TEXT,
        acknowledged_by TEXT
    )
    """)

    # Safe column migration for existing DBs
    cursor.execute("PRAGMA table_info(reports)")
    cols = {row[1] for row in cursor.fetchall()}
    if "audio_mime_type" not in cols:
        cursor.execute("ALTER TABLE reports ADD COLUMN audio_mime_type TEXT")
    if "edited_transcript" not in cols:
        cursor.execute("ALTER TABLE reports ADD COLUMN edited_transcript TEXT")

    # 2. Subsequent updates table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS updates (
        id TEXT PRIMARY KEY,
        report_id TEXT NOT NULL,
        text TEXT NOT NULL,
        category TEXT DEFAULT 'general',
        timestamp TEXT NOT NULL,
        FOREIGN KEY (report_id) REFERENCES reports (id)
    )
    """)

    cursor.execute("PRAGMA table_info(updates)")
    upd_cols = {row[1] for row in cursor.fetchall()}
    if "category" not in upd_cols:
        cursor.execute("ALTER TABLE updates ADD COLUMN category TEXT DEFAULT 'general'")

    # 3. Hospital replies / directives table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS replies (
        id TEXT PRIMARY KEY,
        report_id TEXT NOT NULL,
        message TEXT NOT NULL,
        category TEXT DEFAULT 'general',
        acknowledged_by TEXT,
        timestamp TEXT NOT NULL,
        FOREIGN KEY (report_id) REFERENCES reports (id)
    )
    """)

    # Index for fast client_message_id deduplication lookup
    cursor.execute("""
    CREATE INDEX IF NOT EXISTS idx_client_message_id ON reports (client_message_id)
    """)

    conn.commit()
    conn.close()


def _as_text(val: Any) -> str:
    if isinstance(val, dict):
        val = val.get("value")
    return str(val).lower() if val is not None else ""


def _default_preparations(data: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Generates rule-based operational preparation checklist from structured data."""
    items: List[Dict[str, Any]] = []
    condition = _as_text(data.get("injury_condition"))
    interventions = _as_text(data.get("interventions"))
    incident = _as_text(data.get("incident_type"))
    consciousness_raw = data.get("consciousness")
    consciousness_val = consciousness_raw.get("value") if isinstance(consciousness_raw, dict) else consciousness_raw
    is_unconscious = consciousness_val == "unconscious" or "unconscious" in condition
    vitals = data.get("vitals") if isinstance(data.get("vitals"), dict) else {}

    if any(k in condition for k in ["crush", "fracture"]) or "tourniquet" in interventions or any(k in incident for k in ["crush", "road"]):
        items.append({
            "id": "prep_trauma_bay",
            "label": "Activate Apex Trauma Bay 2 & Resuscitation Team",
            "department": "Trauma Surgery",
            "assigned": True,
            "ruleTrigger": "Trauma mechanism / field intervention reported",
        })
        items.append({
            "id": "prep_blood_bank",
            "label": "Alert Blood Bank for Type & Crossmatch Standby",
            "department": "Transfusion Medicine",
            "assigned": False,
            "ruleTrigger": "Hemorrhagic risk from trauma",
        })

    if is_unconscious or "head" in condition:
        items.append({
            "id": "prep_airway",
            "label": "Airway / Intubation Tray Pre-Positioned",
            "department": "Critical Care / Anesthesia",
            "assigned": True,
            "ruleTrigger": "Unconscious / head injury reported",
        })

    if "breathing" in condition or "respiratory" in incident or (isinstance(vitals.get("spo2"), (int, float)) and vitals["spo2"] < 92):
        items.append({
            "id": "prep_high_flow_o2",
            "label": "High-Flow Oxygen / Respiratory Support Ready",
            "department": "Respiratory Therapy",
            "assigned": True,
            "ruleTrigger": "Respiratory distress / low SpO2 reported",
        })

    if "chest pain" in condition or "cardiac" in incident:
        items.append({
            "id": "prep_ecg",
            "label": "12-Lead ECG Machine Pre-Positioned at Triage",
            "department": "Emergency Nursing",
            "assigned": True,
            "ruleTrigger": "Chest pain / cardiac event reported",
        })

    if not items:
        items.append({
            "id": "prep_resus_general",
            "label": "Prepare Main Resuscitation Bay",
            "department": "Emergency Medicine",
            "assigned": True,
            "ruleTrigger": "Standard inbound ambulance alert",
        })

    return items


def _serialize_report(row: sqlite3.Row, updates: List[sqlite3.Row], replies: List[sqlite3.Row]) -> Dict[str, Any]:
    """Serializes SQLite report row into unified camelCase + compatible API schema."""
    raw = dict(row)
    fields = json.loads(raw.get("fields_json") or "{}")
    data = json.loads(raw.get("data_json") or "{}")

    # Ensure standard field keys exist
    default_field_keys = [
        "age", "gender", "incidentType", "consciousness", "injuryDescription",
        "bp", "pulse", "spo2", "respiratoryRate", "interventions", "etaMinutes"
    ]
    for k in default_field_keys:
        if k not in fields or not isinstance(fields[k], dict):
            fields[k] = {"value": None, "state": "missing"}

    missing_fields = [k for k, v in fields.items() if isinstance(v, dict) and v.get("state") == "missing"]
    unclear_fields = [k for k, v in fields.items() if isinstance(v, dict) and v.get("state") == "unverified"]

    audio_filename = raw.get("audio_filename")
    report_id = raw["id"]
    audio_url = f"/api/reports/{report_id}/audio" if audio_filename else None

    serialized_updates = [
        {
            "id": u["id"],
            "reportId": u["report_id"],
            "text": u["text"],
            "category": dict(u).get("category") or "general",
            "timestamp": u["timestamp"],
        }
        for u in updates
    ]

    serialized_replies = [
        {
            "id": r["id"],
            "reportId": r["report_id"],
            "message": r["message"],
            "category": r["category"] or "general",
            "acknowledgedBy": r["acknowledged_by"] or "Apex Trauma",
            "timestamp": r["timestamp"],
        }
        for r in replies
    ]

    return {
        # Canonical camelCase fields for frontend HandoverReport
        "id": report_id,
        "clientMessageId": raw.get("client_message_id"),
        "ambulanceId": raw.get("ambulance_id"),
        "paramedicName": raw.get("paramedic_name"),
        "hospitalDestination": raw.get("hospital_destination"),
        "originalReport": raw.get("original_report"),
        "editedTranscript": raw.get("edited_transcript"),
        "fullTranscript": raw.get("edited_transcript") or raw.get("original_report"),
        "speechLanguage": raw.get("speech_language") or "ta-IN",
        "speechProvider": raw.get("speech_provider") or "webspeech",
        "isTranscriptEdited": bool(raw.get("is_transcript_edited")),
        "audioFilename": audio_filename,
        "audioUrl": audio_url,
        "audioDurationSeconds": raw.get("audio_duration_seconds"),
        "audioMimeType": raw.get("audio_mime_type"),
        "status": raw.get("status"),
        "priority": raw.get("priority") or "URGENT",
        "priorityReason": raw.get("priority_reason") or "",
        "fields": fields,
        "data": data,
        "flags": {
            "missing_fields": missing_fields,
            "unclear_fields": unclear_fields,
        },
        "sourceMappings": {},
        "vitalsTrend": [],
        "preparations": _default_preparations(data),
        "updatesList": serialized_updates,
        "hospitalReplies": serialized_replies,
        "repliesList": serialized_replies,
        "transcriptsList": [
            {
                "id": "t_init",
                "text": raw.get("original_report") or "",
                "timestamp": raw.get("created_at"),
                "language": raw.get("speech_language") or "ta-IN",
                "isFollowUp": False,
            }
        ],
        "auditLog": [],
        "createdAt": raw.get("created_at"),
        "updatedAt": raw.get("updated_at"),
        "acknowledgedAt": raw.get("acknowledged_at"),
        "acknowledgedBy": raw.get("acknowledged_by"),
        # Snake_case compatibility keys for legacy tests
        "client_message_id": raw.get("client_message_id"),
        "original_report": raw.get("original_report"),
        "audio_filename": audio_filename,
        "audio_duration_seconds": raw.get("audio_duration_seconds"),
        "acknowledged_at": raw.get("acknowledged_at"),
        "acknowledged_by": raw.get("acknowledged_by"),
        "created_at": raw.get("created_at"),
        "updated_at": raw.get("updated_at"),
    }


def save_report_with_status(report_dict: Dict[str, Any]) -> Tuple[Dict[str, Any], bool]:
    """
    Saves an emergency report idempotently.
    Returns (report, created_bool).
    If client_message_id already exists, returns (existing_record, False) without duplicating.
    """
    conn = get_db_connection()
    cursor = conn.cursor()

    client_msg_id = report_dict.get("client_message_id")
    if client_msg_id:
        cursor.execute("SELECT id FROM reports WHERE client_message_id = ?", (client_msg_id,))
        existing = cursor.fetchone()
        if existing:
            conn.close()
            return (get_report_by_id(existing["id"]) or report_dict, False)

    now_iso = datetime.utcnow().isoformat() + "Z"
    report_id = report_dict.get("id") or f"AMB-VR-{int(datetime.utcnow().timestamp() * 1000) % 1000000}"

    # Avoid id collision if caller supplied an existing id with a different client_message_id
    cursor.execute("SELECT id FROM reports WHERE id = ?", (report_id,))
    if cursor.fetchone():
        report_id = f"{report_id}-{int(datetime.utcnow().timestamp() * 1000) % 10000}"

    fields_json = json.dumps(report_dict.get("fields") or {})
    data_json = json.dumps(report_dict.get("data") or {})

    cursor.execute("""
    INSERT INTO reports (
        id, client_message_id, ambulance_id, paramedic_name, hospital_destination,
        original_report, speech_language, speech_provider, is_transcript_edited,
        audio_filename, audio_mime_type, audio_duration_seconds, status, priority, priority_reason,
        fields_json, data_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        report_id,
        client_msg_id or report_id,
        report_dict.get("ambulance_id", "Ambulance-108 (Rapid Unit)"),
        report_dict.get("paramedic_name", "Duty Paramedic"),
        report_dict.get("hospital_destination", "City Trauma Apex Command"),
        report_dict.get("original_report", ""),
        report_dict.get("speech_language", "ta-IN"),
        report_dict.get("speech_provider", "webspeech"),
        1 if report_dict.get("is_transcript_edited") else 0,
        report_dict.get("audio_filename"),
        report_dict.get("audio_mime_type"),
        report_dict.get("audio_duration_seconds"),
        report_dict.get("status", "SENT_TO_SERVER"),
        report_dict.get("priority", "URGENT"),
        report_dict.get("priority_reason", "Pre-arrival triage pending hospital review"),
        fields_json,
        data_json,
        report_dict.get("created_at") or now_iso,
        now_iso,
    ))

    conn.commit()
    conn.close()
    return (get_report_by_id(report_id) or report_dict, True)


def save_report(report_dict: Dict[str, Any]) -> Dict[str, Any]:
    saved, _ = save_report_with_status(report_dict)
    return saved


def get_report_by_id(report_id: str) -> Optional[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT * FROM reports WHERE id = ?", (report_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return None

    cursor.execute("SELECT * FROM updates WHERE report_id = ? ORDER BY timestamp ASC", (report_id,))
    updates = cursor.fetchall()

    cursor.execute("SELECT * FROM replies WHERE report_id = ? ORDER BY timestamp ASC", (report_id,))
    replies = cursor.fetchall()

    conn.close()
    return _serialize_report(row, updates, replies)


def get_all_reports() -> List[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT id FROM reports ORDER BY created_at DESC")
    rows = cursor.fetchall()
    conn.close()

    results = []
    for r in rows:
        rep = get_report_by_id(r["id"])
        if rep:
            results.append(rep)
    return results


def acknowledge_report(report_id: str, acknowledged_by: str = "Apex Trauma Physician") -> Optional[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()

    now_iso = datetime.utcnow().isoformat() + "Z"
    cursor.execute("""
    UPDATE reports
    SET status = 'ACKNOWLEDGED', acknowledged_at = ?, acknowledged_by = ?, updated_at = ?
    WHERE id = ?
    """, (now_iso, acknowledged_by, now_iso, report_id))

    conn.commit()
    conn.close()
    return get_report_by_id(report_id)


def add_reply(report_id: str, message: str, category: str = "general", acknowledged_by: str = "Apex Trauma") -> Optional[Dict[str, Any]]:
    if not get_report_by_id(report_id):
        return None

    conn = get_db_connection()
    cursor = conn.cursor()

    reply_id = f"rep_{int(datetime.utcnow().timestamp() * 1000)}"
    now_iso = datetime.utcnow().isoformat() + "Z"

    cursor.execute("""
    INSERT INTO replies (id, report_id, message, category, acknowledged_by, timestamp)
    VALUES (?, ?, ?, ?, ?, ?)
    """, (reply_id, report_id, message, category, acknowledged_by, now_iso))

    cursor.execute("UPDATE reports SET updated_at = ? WHERE id = ?", (now_iso, report_id))

    conn.commit()
    conn.close()

    return {
        "id": reply_id,
        "reportId": report_id,
        "message": message,
        "category": category,
        "acknowledgedBy": acknowledged_by,
        "timestamp": now_iso,
    }


def add_update(report_id: str, text: str, category: str = "general") -> Optional[Dict[str, Any]]:
    if not get_report_by_id(report_id):
        return None

    conn = get_db_connection()
    cursor = conn.cursor()

    upd_id = f"upd_{int(datetime.utcnow().timestamp() * 1000)}"
    now_iso = datetime.utcnow().isoformat() + "Z"

    cursor.execute("""
    INSERT INTO updates (id, report_id, text, category, timestamp)
    VALUES (?, ?, ?, ?, ?)
    """, (upd_id, report_id, text, category, now_iso))

    cursor.execute("UPDATE reports SET updated_at = ? WHERE id = ?", (now_iso, report_id))

    conn.commit()
    conn.close()

    return {
        "id": upd_id,
        "reportId": report_id,
        "text": text,
        "category": category,
        "timestamp": now_iso,
    }


def update_audio_file(
    report_id: str,
    filename: str,
    duration_sec: Optional[float] = None,
    mime_type: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()

    now_iso = datetime.utcnow().isoformat() + "Z"
    cursor.execute("""
    UPDATE reports
    SET audio_filename = ?,
        audio_mime_type = COALESCE(?, audio_mime_type),
        audio_duration_seconds = COALESCE(?, audio_duration_seconds),
        updated_at = ?
    WHERE id = ?
    """, (filename, mime_type, duration_sec, now_iso, report_id))

    conn.commit()
    conn.close()
    return get_report_by_id(report_id)


def update_report_transcript(report_id: str, transcript: str) -> Optional[Dict[str, Any]]:
    """Stores a staff-edited transcript while preserving the original verbatim report."""
    if not get_report_by_id(report_id):
        return None

    conn = get_db_connection()
    cursor = conn.cursor()

    now_iso = datetime.utcnow().isoformat() + "Z"
    cursor.execute("""
    UPDATE reports
    SET edited_transcript = ?, is_transcript_edited = 1, updated_at = ?
    WHERE id = ?
    """, (transcript.strip(), now_iso, report_id))

    conn.commit()
    conn.close()
    return get_report_by_id(report_id)


# Auto-initialize database schema on module load
init_db()
