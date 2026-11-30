"""
Regression test suite for VOXRELAY backend NLP extraction and speech service invariants.
"""

import asyncio
from backend.nlp_service import extract_clinical_entities
from backend.speech_service import transcribe_audio_service


def test_25_yr_old_girl_bleeding_left_hand():
    res = extract_clinical_entities("25 yr old girl, bleeding in left hand")
    assert res["data"]["age"] == 25
    assert res["fields"]["age"]["state"] == "confirmed"
    assert res["fields"]["age"]["sourceText"] == "25 yr old"
    assert res["sourceMappings"]["age"] == "25 yr old"

    assert res["data"]["gender"] == "female"
    assert res["fields"]["gender"]["state"] == "confirmed"
    assert res["fields"]["gender"]["sourceText"] == "girl"
    assert res["sourceMappings"]["gender"] == "girl"

    assert res["data"]["injury_condition"] == "bleeding in left hand"
    assert res["fields"]["injuryDescription"]["sourceText"] == "bleeding in left hand"
    assert res["sourceMappings"]["injury_condition"] == "bleeding in left hand"

    assert res["data"]["vitals"]["bp"] is None
    assert res["fields"]["bp"]["state"] == "missing"
    assert res["data"]["vitals"]["pulse"] is None
    assert res["fields"]["pulse"]["state"] == "missing"
    assert res["data"]["vitals"]["spo2"] is None
    assert res["fields"]["spo2"]["state"] == "missing"
    assert res["data"]["eta_minutes"] is None
    assert res["fields"]["etaMinutes"]["state"] == "missing"


def test_30_years_old_woman_bleeding_right_hand():
    res = extract_clinical_entities("30 years old woman, bleeding from right hand")
    assert res["data"]["age"] == 30
    assert res["sourceMappings"]["age"] == "30 years old"
    assert res["data"]["gender"] == "female"
    assert res["sourceMappings"]["gender"] == "woman"
    assert res["data"]["injury_condition"] == "bleeding from right hand"
    assert res["sourceMappings"]["injury_condition"] == "bleeding from right hand"

    assert res["data"]["vitals"]["bp"] is None
    assert res["data"]["vitals"]["pulse"] is None
    assert res["data"]["vitals"]["spo2"] is None
    assert res["data"]["eta_minutes"] is None


def test_45_year_old_male_bleeding_left_hand():
    res = extract_clinical_entities("45 year old male, bleeding in left hand")
    assert res["data"]["age"] == 45
    assert res["sourceMappings"]["age"] == "45 year old"
    assert res["data"]["gender"] == "male"
    assert res["sourceMappings"]["gender"] == "male"
    assert res["data"]["injury_condition"] == "bleeding in left hand"
    assert res["sourceMappings"]["injury_condition"] == "bleeding in left hand"

    assert res["data"]["vitals"]["bp"] is None
    assert res["data"]["vitals"]["pulse"] is None
    assert res["data"]["vitals"]["spo2"] is None
    assert res["data"]["eta_minutes"] is None


def test_yrs_old_boy_man_and_bleeding_on_hand():
    res = extract_clinical_entities("25 yrs old boy, bleeding on the right hand")
    assert res["data"]["age"] == 25
    assert res["sourceMappings"]["age"] == "25 yrs old"
    assert res["data"]["gender"] == "male"
    assert res["sourceMappings"]["gender"] == "boy"
    assert res["data"]["injury_condition"] == "bleeding on the right hand"
    assert res["sourceMappings"]["injury_condition"] == "bleeding on the right hand"

    res_man = extract_clinical_entities("50 yrs old man, bleeding on left hand")
    assert res_man["data"]["age"] == 50
    assert res_man["data"]["gender"] == "male"
    assert res_man["sourceMappings"]["gender"] == "man"
    assert res_man["data"]["injury_condition"] == "bleeding on left hand"


def test_new_patient_after_previous_male_report_does_not_carry_demographics():
    prev = extract_clinical_entities("45 year old male, chest pain, BP 130/85, pulse 94, SpO2 96, ETA 5 minutes")
    assert prev["data"]["age"] == 45
    assert prev["data"]["gender"] == "male"

    nxt = extract_clinical_entities("bleeding from right hand")
    assert nxt["data"]["age"] is None
    assert nxt["fields"]["age"]["state"] == "missing"
    assert nxt["data"]["gender"] is None
    assert nxt["fields"]["gender"]["state"] == "missing"
    assert nxt["data"]["vitals"]["bp"] is None
    assert nxt["data"]["vitals"]["pulse"] is None
    assert nxt["data"]["vitals"]["spo2"] is None
    assert nxt["data"]["eta_minutes"] is None
    assert nxt["data"]["injury_condition"] == "bleeding from right hand"


def test_real_recording_never_returns_demo_sample_when_demo_mode_false():
    res = asyncio.run(
        transcribe_audio_service(
            file_bytes=b"RIFF\x00\x00\x00\x00WAVE",
            language="en-IN",
            demo_mode=False,
        )
    )
    assert res["is_demo_mode"] is False
    assert "45 year old male" not in (res.get("transcript") or "")
