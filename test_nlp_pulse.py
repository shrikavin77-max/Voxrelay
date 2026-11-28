"""
Test suite verifying pulse variations against backend/nlp_service.py:
1. pulse is fast
2. pulse is very fast
3. pulse is extremely fast
4. pulse is too weak
5. pulse is irregular
6. pulse is 110
7. pulse is something
"""
import sys
from backend.nlp_service import extract_clinical_entities

cases = [
    ("pulse is fast", "unverified", None),
    ("pulse is very fast", "unverified", None),
    ("pulse is extremely fast", "unverified", None),
    ("pulse is too weak", "unverified", None),
    ("pulse is irregular", "unverified", None),
    ("pulse is 110", "confirmed", 110),
    ("pulse is something", "unverified", None),
    ("unspoken", "missing", None),
]

passed = 0
total = len(cases)

print("=" * 65)
print("  BACKEND NLP_SERVICE.PY PULSE VARIATION VERIFICATION")
print("=" * 65)

for phrase, expected_state, expected_value in cases:
    if phrase == "unspoken":
        text = "Patient 40 male, BP 120/80"
    else:
        text = f"Patient 40 male, {phrase}, BP 120/80"
    result = extract_clinical_entities(text)
    pulse_field = result["fields"]["pulse"]
    pulse_data = result["data"]["vitals"]["pulse"]
    
    actual_state = pulse_field["state"]
    actual_value = pulse_field["value"]
    
    # Invariant checks:
    # 1. State must match expected
    # 2. Value must match expected (None for unverified, 110 for confirmed)
    # 3. If unverified, value must be None and state must NOT be missing
    # 4. If unverified, vitals.pulse in data must be None (no invented values)
    success = (
        actual_state == expected_state and
        actual_value == expected_value and
        pulse_data == expected_value
    )
    
    if expected_state == "unverified":
        if actual_state == "missing":
            success = False
            note = "INCORRECTLY CLASSIFIED AS MISSING"
        elif actual_value is not None:
            success = False
            note = f"INVENTED VALUE: {actual_value}"
        else:
            note = "UNVERIFIED, no invented number"
    else:
        note = f"CONFIRMED value={actual_value}"
        
    if success:
        passed += 1
        print(f"✅ [PASS] '{phrase}': state={actual_state}, value={actual_value} ({note})")
    else:
        print(f"❌ [FAIL] '{phrase}': expected state={expected_state}, value={expected_value}; got state={actual_state}, value={actual_value}")

print("=" * 65)
print(f"RESULTS: {passed} / {total} PASSED")
print("=" * 65)

if passed == total:
    sys.exit(0)
else:
    sys.exit(1)
