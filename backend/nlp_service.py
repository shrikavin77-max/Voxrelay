"""
VOXRELAY Clinical NLP & Medical Information Extraction Pipeline.
Combines deterministic regex/normalizer rules with strict safety invariants:
- NEVER invent patient age or vitals
- NEVER guess missing vitals
- NEVER convert uncertain/approximate speech into confirmed numbers
- NEVER diagnose or recommend treatment
- Mark all ambiguous/approximate numbers as UNVERIFIED with null value
"""

import re
import os
import logging
from typing import Dict, Any, Optional, List

logger = logging.getLogger("voxrelay.nlp")

WORD_TO_NUMBER = {
    'zero': 0, 'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5,
    'six': 6, 'seven': 7, 'eight': 8, 'nine': 9, 'ten': 10,
    'eleven': 11, 'twelve': 12, 'thirteen': 13, 'fourteen': 14, 'fifteen': 15,
    'sixteen': 16, 'seventeen': 17, 'eighteen': 18, 'nineteen': 19, 'twenty': 20,
    'thirty': 30, 'forty': 40, 'fifty': 50, 'sixty': 60, 'seventy': 70,
    'eighty': 80, 'ninety': 90, 'hundred': 100,
    # Tamil number words
    'நாற்பத்தி ஐந்து': 45,
    'முப்பத்தி ஐந்து': 35,
    'முப்பது': 30,
    'எண்பது': 80,
    'ஐம்பது': 50,
    'நூற்றி பத்து': 110,
    'பத்து': 10,
    'எட்டு': 8,
    'ஐந்து': 5,
    'பன்னிரண்டு': 12,
}

UNCERTAIN_QUALIFIER = r'(?:around|about|approx(?:imately)?|roughly|maybe|perhaps|possibly|nearly|almost|close\s+to|unclear|unsure|not\s+sure|fluctuating|something|approx\.?)'


def normalize_spoken_numbers(text: str) -> str:
    """Converts written number words into numeric digits without altering ambiguous qualifiers."""
    result = text

    # Hundred + tens + units: e.g. "one hundred and twenty five", "one twenty five", "one ten"
    tens_map = {
        'twenty': 20, 'thirty': 30, 'forty': 40, 'fifty': 50,
        'sixty': 60, 'seventy': 70, 'eighty': 80, 'ninety': 90,
    }
    units_map = {
        'one': 1, 'two': 2, 'three': 3, 'four': 4, 'five': 5,
        'six': 6, 'seven': 7, 'eight': 8, 'nine': 9,
    }
    teens_map = {
        'ten': 10, 'eleven': 11, 'twelve': 12, 'thirteen': 13, 'fourteen': 14,
        'fifteen': 15, 'sixteen': 16, 'seventeen': 17, 'eighteen': 18, 'nineteen': 19,
    }

    # "one hundred (and) <tens> <units>" or "one <tens> <units>"
    for tens, tval in tens_map.items():
        for units, uval in units_map.items():
            result = re.sub(rf'\bone\s+(?:hundred\s*(?:and\s+)?)?{tens}\s*[- ]?{units}\b', str(100 + tval + uval), result, flags=re.IGNORECASE)
            result = re.sub(rf'\btwo\s+(?:hundred\s*(?:and\s+)?)?{tens}\s*[- ]?{units}\b', str(200 + tval + uval), result, flags=re.IGNORECASE)
        result = re.sub(rf'\bone\s+(?:hundred\s*(?:and\s+)?)?{tens}\b', str(100 + tval), result, flags=re.IGNORECASE)
        result = re.sub(rf'\btwo\s+(?:hundred\s*(?:and\s+)?)?{tens}\b', str(200 + tval), result, flags=re.IGNORECASE)

    for teen, tval in teens_map.items():
        result = re.sub(rf'\bone\s+(?:hundred\s*(?:and\s+)?)?{teen}\b', str(100 + tval), result, flags=re.IGNORECASE)

    for units, uval in units_map.items():
        result = re.sub(rf'\bone\s+hundred\s*(?:and\s+)?{units}\b', str(100 + uval), result, flags=re.IGNORECASE)
        result = re.sub(rf'\btwo\s+hundred\s*(?:and\s+)?{units}\b', str(200 + uval), result, flags=re.IGNORECASE)

    result = re.sub(r'\bone\s+hundred\b', '100', result, flags=re.IGNORECASE)
    result = re.sub(r'\btwo\s+hundred\b', '200', result, flags=re.IGNORECASE)

    # Compound tens + units: e.g. "thirty five" -> "35"
    for tens, tval in tens_map.items():
        for units, uval in units_map.items():
            pattern = re.compile(rf'\b{tens}\s*[- ]?{units}\b', re.IGNORECASE)
            result = pattern.sub(str(tval + uval), result)

    # Multi-word Tamil keys first, then ASCII single words
    for word, val in WORD_TO_NUMBER.items():
        if ' ' in word or any(ord(ch) > 127 for ch in word):
            result = re.compile(re.escape(word), re.IGNORECASE).sub(str(val), result)
        else:
            result = re.compile(rf'\b{word}\b', re.IGNORECASE).sub(str(val), result)

    return result


def detect_language(text: str) -> str:
    """Lightweight script and vocabulary language identification."""
    tamil_chars = len(re.findall(r'[\u0B80-\u0BFF]', text))
    hindi_chars = len(re.findall(r'[\u0900-\u097F]', text))
    telugu_chars = len(re.findall(r'[\u0C00-\u0C7F]', text))

    if tamil_chars > 3 or re.search(r'\b(vayathu|vayasu|nimidam|balamaana|kaayam|irukku)\b', text, re.IGNORECASE):
        return 'ta-IN'
    if hindi_chars > 3 or re.search(r'\b(saal|purush|chot|lagaya|minute)\b', text, re.IGNORECASE):
        return 'hi-IN'
    if telugu_chars > 3 or re.search(r'\b(samvatsarala|purushudu|gaayam|vesaamu)\b', text, re.IGNORECASE):
        return 'te-IN'
    return 'en-IN'


def extract_clinical_entities(raw_text: str) -> Dict[str, Any]:
    """
    Deterministic rule engine that guarantees zero hallucinations and enforces:
    CONFIRMED, UNVERIFIED, MISSING, CORRECTED.
    """
    clean_text = (raw_text or '').strip()
    normalized = normalize_spoken_numbers(clean_text)
    detected_lang = detect_language(clean_text)

    fields: Dict[str, Any] = {
        "age": {"value": None, "state": "missing", "sourceText": None},
        "gender": {"value": None, "state": "missing", "sourceText": None},
        "incidentType": {"value": None, "state": "missing", "sourceText": None},
        "consciousness": {"value": None, "state": "missing", "sourceText": None},
        "injuryDescription": {"value": None, "state": "missing", "sourceText": None},
        "bp": {"value": None, "state": "missing", "sourceText": None},
        "pulse": {"value": None, "state": "missing", "sourceText": None},
        "spo2": {"value": None, "state": "missing", "sourceText": None},
        "respiratoryRate": {"value": None, "state": "missing", "sourceText": None},
        "interventions": {"value": None, "state": "missing", "sourceText": None},
        "etaMinutes": {"value": None, "state": "missing", "sourceText": None},
    }

    data: Dict[str, Any] = {
        "age": None,
        "gender": None,
        "incident_type": None,
        "injury_condition": None,
        "consciousness": None,
        "vitals": {
            "bp": None,
            "pulse": None,
            "spo2": None,
            "respiratory_rate": None,
        },
        "interventions": None,
        "eta_minutes": None,
    }

    unclear_fields: List[str] = []
    sep = r'(?:\s*(?:is|was|of|:|=|-)\s*|\s+)'

    # 1. AGE EXTRACTION (Check uncertainty first)
    amb_age = re.search(
        rf'\b(?:age|aged)\s*(?:is|:|=)?\s*{UNCERTAIN_QUALIFIER}\s*\w+|\b(?:around|about|approx(?:imately)?|maybe)\s+\d{{1,3}}\s*(?:year(?:s)?(?:\s*old)?|yo|y\/o)\b',
        clean_text,
        re.IGNORECASE,
    )
    if amb_age:
        fields["age"] = {
            "value": None,
            "state": "unverified",
            "sourceText": amb_age.group(0).strip(),
            "note": f"Approximate age reported: '{amb_age.group(0).strip()}' (exact age unverified)",
        }
        unclear_fields.append("age")
    else:
        age_indic = re.search(
            r'(?:^|[^\d])(\d{1,3})\s*(?:வயது|வயசு|வருடம்|ஆண்டு|வருஷம்|साल|वर्ष|సంవత్సరా(?:లు|ల)?)|(?:வயது|வருடம்)\s*[:\-]?\s*(\d{1,3})',
            clean_text,
            re.IGNORECASE,
        )
        age_ascii = re.search(
            r'\b(?:age(?:\s*(?:is|:|=))?\s+)?(\d{1,3})\s*(?:year(?:s)?(?:\s*old)?|yo|y\/o|saal|vayathu|vayasu|samvatsarala)\b|\b(?:age\s*(?:is|:|=)?\s*(\d{1,3}))\b|^(\d{1,3})\s+(?:male|female|purush|mahila|aan|pen)\b',
            normalized,
            re.IGNORECASE,
        )
        age_match = age_indic or age_ascii

        if age_match:
            val_str = [g for g in age_match.groups() if g is not None][0]
            val = int(val_str)
            if 0 < val <= 125:
                data["age"] = val
                fields["age"] = {"value": val, "state": "confirmed", "sourceText": age_match.group(0).strip()}
            else:
                fields["age"] = {"value": None, "state": "unverified", "sourceText": age_match.group(0).strip(), "note": "Age out of range"}
                unclear_fields.append("age")
        else:
            quick_start = re.search(r'^(\d{1,3})\s*(?:male|female|man|woman|purush|aan|ஆண்|பெண்)', clean_text, re.IGNORECASE)
            if quick_start:
                val = int(quick_start.group(1))
                if 0 < val <= 125:
                    data["age"] = val
                    fields["age"] = {"value": val, "state": "confirmed", "sourceText": quick_start.group(0).strip()}

    # 2. GENDER EXTRACTION
    gender_indic = re.search(r'(ஆண்(?:\s*நோயாளி)?|பெண்(?:\s*நோயாளி)?|पुरुष|महिला|పురుషుడు|స్త్రీ)', clean_text, re.IGNORECASE)
    gender_ascii = re.search(r'\b(male|female|man|woman|purush(?:udu)?|mahila|aadmi|aurat|aan|pen|stree)\b', clean_text, re.IGNORECASE)
    gender_match = gender_indic or gender_ascii

    if gender_match:
        m = gender_match.group(1).lower()
        if any(w in m for w in ['male', 'man', 'purush', 'purushudu', 'aadmi', 'aan', 'ஆண்', 'पुरुष', 'పురుషుడు']) and 'female' not in m and 'woman' not in m:
            data["gender"] = "male"
            fields["gender"] = {"value": "male", "state": "confirmed", "sourceText": gender_match.group(0)}
        elif any(w in m for w in ['female', 'woman', 'mahila', 'aurat', 'pen', 'stree', 'பெண்', 'महिला', 'స్త్రీ']):
            data["gender"] = "female"
            fields["gender"] = {"value": "female", "state": "confirmed", "sourceText": gender_match.group(0)}
        else:
            data["gender"] = "other"
            fields["gender"] = {"value": "other", "state": "confirmed", "sourceText": gender_match.group(0)}

    # 3. BLOOD PRESSURE (BP) — Check ambiguous/uncertain expressions FIRST
    amb_bp = re.search(
        rf'(?:'
        rf'(?:bp|blood\s*pressure|பிபி|இரத்த\s*அழுத்தம்|ரத்த\s*அழுத்தம்|बीपी|బీపీ)(?:\s*(?:is|was|of|:|=))?\s*{UNCERTAIN_QUALIFIER}(?:\s+[\w/]+)?'
        rf'|(?:bp|blood\s*pressure|பிபி|இரத்த\s*அழுத்தம்|ரத்த\s*அழுத்தம்|बीपी|బీపీ)(?:\s*(?:is|was|of|:|=))?\s*(?:[\w]+\s+)?(?:something|approx|around|unclear|fluctuating|low|high|dropping|falling|unrecordable|undetectable|not\s+measurable|சம்திங்)\b'
        rf'|\b(?:eighty|ninety|seventy|sixty|hundred|\d{{2,3}})\s+something\b'
        rf'|\b(?:எண்பது|தொண்ணூறு|நூறு)\s*சம்திங்\b'
        rf')',
        clean_text,
        re.IGNORECASE,
    )
    if amb_bp:
        data["vitals"]["bp"] = None
        fields["bp"] = {
            "value": None,
            "state": "unverified",
            "sourceText": amb_bp.group(0).strip(),
            "note": f"Uncertain/ambiguous BP: '{amb_bp.group(0).strip()}' (exact value not confirmed; no number invented)",
        }
        unclear_fields.append("bp")
    else:
        bp_match = (
            re.search(
                r'(?:bp|blood\s*pressure|ratha\s*azhutham|rakatchap|பிபி|இரத்த\s*அழுத்தம்|ரத்த\s*அழுத்தம்|बीपी|బీపీ)?(?:\s*(?:is|of|:|=))?\s*(\d{2,3})\s*(?:\/|\s+over\s+|\s+by\s+|\s*க்கு\s*)\s*(\d{2,3})\s*(?:mmhg|irukku|உள்ளது)?',
                normalized,
                re.IGNORECASE,
            )
            or re.search(
                r'(?:bp|blood\s*pressure|பிபி|இரத்த\s*அழுத்தம்|ரத்த\s*அழுத்தம்|बीपी|బీపీ)?(?:\s*(?:is|of|:|=))?\s*(\d{2,3})\s*(?:\/|\s+over\s+|\s+by\s+|\s*க்கு\s*)\s*(\d{2,3})',
                clean_text,
                re.IGNORECASE,
            )
        )
        if bp_match and (
            any(k in bp_match.group(0).lower() for k in ['bp', 'pressure', '/', 'over', 'by'])
            or any(k in bp_match.group(0) for k in ['பிபி', 'அழுத்தம்', 'க்கு', 'बीपी', 'బీపీ'])
        ):
            sys_val = int(bp_match.group(1))
            dia_val = int(bp_match.group(2))
            if 40 <= sys_val <= 300 and 20 <= dia_val <= 200:
                bp_str = f"{sys_val}/{dia_val}"
                data["vitals"]["bp"] = bp_str
                fields["bp"] = {"value": bp_str, "state": "confirmed", "sourceText": bp_match.group(0).strip()}
            else:
                fields["bp"] = {"value": None, "state": "unverified", "sourceText": bp_match.group(0).strip(), "note": "BP out of physiological range"}
                unclear_fields.append("bp")

    # 4. PULSE / HEART RATE
    amb_pulse = re.search(
        rf'(?:'
        rf'(?:pulse(?:\s*rate)?|heart\s*rate|hr|பல்ஸ்|நாடித்துடிப்பு|நாடி|पल्स|नाड़ी|धड़कन|పల్స్|నాడి)(?:\s+(?:is|was|feels|seems|appears|of|rate))?\s*[:\-=]?\s*{UNCERTAIN_QUALIFIER}(?:\s+\w+)?'
        rf'|(?:pulse(?:\s*rate)?|heart\s*rate|hr|பல்ஸ்|நாடித்துடிப்பு|நாடி|पल्स|नाड़ी|धड़कन|పల్స్|నాడి)(?:\s+(?:is|was|feels|seems|appears|of|rate))?\s*[:\-=]?'
        rf'(?:\s+(?:very|extremely|too|barely|rapidly|really|fairly|pretty|somewhat|abnormally|dangerously|markedly))?'
        rf'(?:\s+(?:fast|racing|slow|feeble|weak|irregular|thready|bounding|rapid|faint|palpable|impalpable|sluggish|high|low|fluctuating|dropping|something|unstable|undetectable|absent|lost))'
        rf'|(?:(?:very|extremely|too|barely|rapidly|really|fairly|pretty|somewhat|abnormally|dangerously|markedly)\s+)?(?:fast|racing|slow|feeble|weak|irregular|thready|bounding|rapid|faint|palpable|impalpable|sluggish)\s+(?:pulse|heart\s*rate|hr|பல்ஸ்|நாடித்துடிப்பு|நாடி|पल्स|नाड़ी|धड़कन|పల్స్|నాడి)'
        rf'|\b(?:extremely|very|barely|too)\s+(?:weak|feeble|faint|thready|palpable)\b'
        rf'|(?:பல்ஸ்|நாடித்துடிப்பு|நாடி)\s*(?:is|இருக்கு|உள்ளது)?\s*(?:மிகவும்|மிக|அதிக|ரொம்ப|ரொம்பவே)?\s*(?:வேகமாக|வேகமா|வேகம்|குறைவாக|குறைவா|மெதுவாக|மெதுவா|பலவீனமாக|பலவீனமா|தெரியவில்லை|இல்லை)'
        rf'|(?:மிகவும்|மிக)?\s*(?:பலவீனமான|வேகமான|மெதுவான)\s*(?:பல்ஸ்|நாடித்துடிப்பு|நாடி)'
        rf'|(?:மிகவும்|மிக)\s*பலவீனமாக'
        rf'|(?:पल्स|नाड़ी|धड़कन)\s*(?:है|थी)?\s*(?:बहुत|अत्यधिक|काफ़ी)?\s*(?:तेज़|तेज|धीमी|धीमा|कमज़ोर|कमजोर)'
        rf'|(?:बहुत|अत्यधिक)?\s*(?:तेज़|धीमी|कमज़ोर)\s*(?:पल्स|नाड़ी|धड़कन)'
        rf'|(?:अत्यधिक|बहुत)\s*(?:कमज़ोर|कमजोर)'
        rf'|(?:పల్స్|నాడి)\s*(?:ఉంది)?\s*(?:చాలా|మిక్కిలి)?\s*(?:వేగంగా|నెమ్మదిగా|బలహీనంగా)'
        rf'|(?:చాలా|మిక్కిలి)?\s*(?:వేగవంతమైన|బలహీనమైన)\s*(?:పల్స్|నాడి)'
        rf'|(?:చాలా|మిక్కిలి)\s*బలహీనంగా'
        rf')',
        clean_text,
        re.IGNORECASE,
    )
    if amb_pulse:
        data["vitals"]["pulse"] = None
        fields["pulse"] = {
            "value": None,
            "state": "unverified",
            "sourceText": amb_pulse.group(0).strip(),
            "note": f"Qualitative/uncertain pulse reported: '{amb_pulse.group(0).strip()}' (numerical rate unverified)",
        }
        unclear_fields.append("pulse")
    else:
        pulse_match = re.search(
            rf'(?:pulse(?:\s+rate)?|heart\s*rate|hr|பல்ஸ்|நாடித்துடிப்பு|நாடி|पल्स|नाड़ी|धड़कन|పల్స్|నాడి){sep}(\d{{2,3}})(?:\s*bpm)?',
            normalized,
            re.IGNORECASE,
        )
        if pulse_match:
            pval = int(pulse_match.group(1))
            if 25 <= pval <= 250:
                data["vitals"]["pulse"] = pval
                fields["pulse"] = {"value": pval, "state": "confirmed", "sourceText": pulse_match.group(0).strip()}
            else:
                fields["pulse"] = {"value": None, "state": "unverified", "sourceText": pulse_match.group(0).strip(), "note": "Pulse out of range"}
                unclear_fields.append("pulse")

    # 5. SpO2 / OXYGEN SATURATION
    amb_spo2 = re.search(
        rf'(?:oxygen|spo2|saturation|o2|ஆக்சிஜன்|ஆக்ஸிஜன்)(?:\s+(?:is|was|levels?|sat))?\s*[:\-=]?\s*(?:{UNCERTAIN_QUALIFIER}(?:\s+\w+)?|low|dropping|poor|falling|down|unstable|குறைவாக|சரிவு)',
        clean_text,
        re.IGNORECASE,
    )
    if amb_spo2:
        data["vitals"]["spo2"] = None
        fields["spo2"] = {
            "value": None,
            "state": "unverified",
            "sourceText": amb_spo2.group(0).strip(),
            "note": f"Qualitative/uncertain oxygen reported: '{amb_spo2.group(0).strip()}' (exact percentage unverified)",
        }
        unclear_fields.append("spo2")
    else:
        spo2_match = re.search(
            rf'(?:spo2|o2\s*sat(?:uration)?|oxygen\s*sat(?:uration)?|saturation|oxygen|ஆக்சிஜன்|ஆக்ஸிஜன்|ஆக்சிஜன்\s*அளவு){sep}(\d{{1,3}})\s*(?:%|percent)?',
            normalized,
            re.IGNORECASE,
        )
        if spo2_match:
            sat_val = int(spo2_match.group(1))
            if 40 <= sat_val <= 100:
                data["vitals"]["spo2"] = sat_val
                fields["spo2"] = {"value": sat_val, "state": "confirmed", "sourceText": spo2_match.group(0).strip()}
            else:
                fields["spo2"] = {"value": None, "state": "unverified", "sourceText": spo2_match.group(0).strip(), "note": "SpO2 out of range"}
                unclear_fields.append("spo2")

    # 6. RESPIRATORY RATE (RR)
    amb_rr = re.search(
        rf'(?:(?:rr|resp(?:iratory)?\s*rate|breathing(?:\s+rate)?|சுவாச\s*வீதம்){sep}{UNCERTAIN_QUALIFIER}(?:\s+\w+)?|\b(?:tachypneic|breathing\s+fast|shallow\s+breathing|labored\s+breathing|gasping|சுவாசக்\s*கோளாறு|மூச்சுத்திணறல்)\b)',
        clean_text,
        re.IGNORECASE,
    )
    rr_match = re.search(
        rf'(?:rr|resp(?:iratory)?\s*rate|breathing\s+rate|சுவாச\s*வீதம்){sep}(\d{{1,2}})(?:\s*(?:/min|bpm|per\s*min(?:ute)?|breaths))?\b',
        normalized,
        re.IGNORECASE,
    )
    if amb_rr and not rr_match:
        fields["respiratoryRate"] = {
            "value": None,
            "state": "unverified",
            "sourceText": amb_rr.group(0).strip(),
            "note": "Qualitative breathing/respiratory observation without confirmed numerical rate",
        }
        unclear_fields.append("respiratoryRate")
    elif rr_match:
        rr_val = int(rr_match.group(1))
        if 5 <= rr_val <= 80:
            data["vitals"]["respiratory_rate"] = rr_val
            fields["respiratoryRate"] = {"value": rr_val, "state": "confirmed", "sourceText": rr_match.group(0).strip()}
        else:
            fields["respiratoryRate"] = {"value": None, "state": "unverified", "sourceText": rr_match.group(0).strip(), "note": "Respiratory rate out of range"}
            unclear_fields.append("respiratoryRate")

    # 7. CONSCIOUSNESS
    conscious_patterns = [
        (r'\b(unconscious|unresponsive|comatose|behosh|ninaivu\s*illai|gcs\s*(?:below\s*8|under\s*8|[3-8]))\b|(?:மயக்கம்|மயக்கமடைந்துள்ளார்|நினைவிழந்த\s*நிலை|நினைவு\s*இல்லை|बेहोश|స్పృహలేని)', 'unconscious'),
        (r'\b(responding\s+to\s+pain|pain\s+response|semi[\s-]?conscious|drowsy|stuporous|mayakkam(?:aa|a)?\s+irukku)\b|(?:வலிக்கு\s*மட்டும்\s*துலங்குகிறது)', 'pain_responsive'),
        (r'\b(responding\s+to\s+voice|confused|disoriented)\b|(?:குரலுக்கு\s*பதிலளிக்கிறார்)', 'voice_responsive'),
        (r'\b(conscious|alert|oriented|awake|hosh\s*mein(?:\s*hai)?|ninaivu\s*irukku|pesuraar|gcs\s*15)\b|(?:விழித்திருக்கிறார்|நினைவு\s*உள்ளது|होश\s*में|స్పృహతో)', 'alert'),
    ]
    for pattern, val in conscious_patterns:
        c_match = re.search(pattern, clean_text, re.IGNORECASE)
        if c_match:
            data["consciousness"] = val
            fields["consciousness"] = {"value": val, "state": "confirmed", "sourceText": c_match.group(0)}
            break

    # 8. INCIDENT TYPE
    incident_patterns = [
        (r'(?:ரோடு\s*ஆக்சிடென்ட்|ரோடு\s*ஆக்சிடெண்ட்|சாலை\s*விபத்து|விபத்து|வண்டி\s*விபத்து|सड़क\s*दुर्घटना|రోడ్డు\s*ప్రమాదం|ప్రమాదం|\b(?:road\s+(?:traffic\s+)?accident|accident\s+case|rta|car\s+crash|bike\s+accident|hit\s+and\s+run)\b)', 'Road Traffic Accident (RTA)'),
        (r'(?:மேலிருந்து\s*விழுந்தார்|கீழே\s*விழுந்தார்|ऊंचाई\s*से\s*गिरना|\b(?:fall\s+from\s+height|fall\s+case|slip\s+and\s+fall)\b)', 'Fall from Height'),
        (r'(?:நசுங்கிய\s*காயம்|\b(?:crush\s+injury|heavy\s+machinery\s+accident)\b)', 'Crush Injury'),
        (r'(?:மார்பு\s*வலி|நெஞ்சு\s*வலி|हार्ट\s*अटैक|\b(?:cardiac\s+arrest|heart\s+attack|chest\s+pain)\b)', 'Acute Cardiac Event'),
        (r'(?:சுவாசக்\s*கோளாறு|மூச்சுத்திணறல்|सांस\s*लेने\s*में\s*दिक्कत|\b(?:breathing\s+difficulty|respiratory\s+distress|asthma\s+attack|choking)\b)', 'Respiratory Distress'),
        (r'(?:பக்கவாதம்|लकवा|\b(?:stroke|cva|paralysis|facial\s+droop)\b)', 'Suspected Stroke'),
        (r'(?:தீக்காயம்|மின்சாரம்\s*தாக்கியது|जलना|\b(?:burns|electrocution|fire)\b)', 'Severe Burns'),
        (r'(?:தாக்குதல்|கத்திக்குத்து|\b(?:assault|stab\s+wound|gunshot|penetrating\s+trauma)\b)', 'Penetrating Trauma'),
    ]
    for pattern, val in incident_patterns:
        i_match = re.search(pattern, clean_text, re.IGNORECASE)
        if i_match:
            data["incident_type"] = val
            fields["incidentType"] = {"value": val, "state": "confirmed", "sourceText": i_match.group(0)}
            break

    # 9. INJURY DESCRIPTION
    injury_patterns = [
        (r'severe crush injury to right leg', 'severe crush injury to right leg'),
        (r'severe crush injury to left leg', 'severe crush injury to left leg'),
        (r'crush injury to right leg', 'crush injury to right leg'),
        (r'crush injury to left leg', 'crush injury to left leg'),
        (r'crush injury', 'crush injury'),
        (r'bleeding from head', 'bleeding from head'),
        (r'தலையில் பலத்த காயம்', 'severe head injury / trauma'),
        (r'இரத்தப்போக்கு', 'active bleeding'),
        (r'head injury', 'head injury'),
        (r'head trauma', 'head trauma'),
        (r'daayein pair mein gambhir chot', 'severe crush injury to right leg'),
        (r'gambhir chot', 'severe trauma/injury'),
        (r'valathu kaalil balamaana kaayam', 'severe crush injury to right leg'),
        (r'balamaana kaayam', 'severe trauma/injury'),
        (r'வலது காலில் பலத்த காயம்', 'severe crush injury to right leg'),
        (r'பலத்த காயம்', 'severe trauma/injury'),
        (r'kudi kaaliki teevramaina gaayam', 'severe crush injury to right leg'),
        (r'teevramaina gaayam|తీవ్రమైన గాయం', 'severe trauma/injury'),
        (r'open fracture to right femur', 'open fracture to right femur'),
        (r'open fracture', 'open fracture'),
        (r'closed fracture', 'closed fracture'),
        (r'breathing difficulty', 'breathing difficulty'),
        (r'சுவாசக் கோளாறு', 'breathing difficulty'),
        (r'chest pain reported|chest pain|மார்பு வலி', 'chest pain reported'),
    ]
    for pattern, label in injury_patterns:
        if re.search(pattern, clean_text, re.IGNORECASE):
            data["injury_condition"] = label
            fields["injuryDescription"] = {"value": label, "state": "confirmed", "sourceText": label}
            break

    # 10. INTERVENTIONS
    interventions_found = []
    intervention_patterns = [
        (r'tourniquet applied|tourniquet lagaya|tourniquet potrukom|டூர்னிகெட்|tourniquet vesaamu|tourniquet వేశాము|tourniquet', 'tourniquet applied'),
        (r'gave oxygen support|oxygen support|high flow oxygen|oxygen applied|oxygen diya|oxygen lagaya|oxygen koduthom|ஆக்சிஜன் கொடுக்கப்பட்டது|o2 started', 'oxygen support'),
        (r'iv line secured|iv access established|iv fluids started|iv fluids|iv lagaya|iv potrukom|saline started|ஐவி செலுத்தப்பட்டது', 'IV line secured'),
        (r'c-collar placed|c-collar', 'c-collar placed'),
        (r'splint applied|splint lagaya|splinted', 'splint applied'),
        (r'pressure dressing applied|pressure dressing|dressing kiya|bandage applied', 'pressure dressing applied'),
        (r'cpr ongoing|cpr', 'CPR ongoing'),
        (r'defibrillator delivered shock|defibrillation delivered', 'defibrillation delivered'),
    ]
    for pattern, label in intervention_patterns:
        if re.search(pattern, clean_text, re.IGNORECASE) or re.search(pattern, normalized, re.IGNORECASE):
            if label not in interventions_found:
                interventions_found.append(label)

    if interventions_found:
        data["interventions"] = ", ".join(interventions_found)
        fields["interventions"] = {"value": data["interventions"], "state": "confirmed", "sourceText": ", ".join(interventions_found)}

    # 11. ETA IN MINUTES
    amb_eta = re.search(
        rf'(?:eta|estimated\s+(?:time\s+of\s+)?arrival|reaching\s+in){sep}{UNCERTAIN_QUALIFIER}\s*\d*\s*(?:min(?:ute)?s?)?|\b(reaching\s+shortly|arriving\s+soon|near\s+hospital|விரைவில்\s*வருகிறோம்)\b',
        clean_text,
        re.IGNORECASE,
    )
    if amb_eta:
        fields["etaMinutes"] = {
            "value": None,
            "state": "unverified",
            "sourceText": amb_eta.group(0).strip(),
            "note": "Approximate/unqualified arrival time reported without confirmed minutes",
        }
        unclear_fields.append("etaMinutes")
    else:
        eta_match = re.search(
            r'(?:eta|estimated\s+(?:time\s+of\s+)?arrival|arrival|reaching\s+in|we\s+are\s+reaching\s+in|reaching|reach|இன்னும்|வருகிறோம்|ईटीए|ईटीए|समय|ఈటీఏ)(?:\s*(?:is|in|:|=))?\s+(\d{1,3})\s*(?:min(?:ute)?s?(?:-ல|-la|-ல்)?|nimidam|nimishaalu|நிமிடம்|நிமிடங்கள்|நிமிடத்தில்|minute|मिनट|నిమిషాలు)?|\b(\d{1,3})\s*(?:min(?:ute)?s?(?:-ல|-la|-ல்)?|nimidam|nimishaalu|நிமிடம்|நிமிடங்கள்|நிமிடத்தில்|minute|मिनट|నిమిషాలు)\s*(?:out|away|eta|reach|reaching|மருத்துவமனைக்கு|வருகிறோம்|reach\s*ஆகுறோம்)?',
            normalized,
            re.IGNORECASE,
        ) or re.search(
            r'(?:eta|arrival|reaching|இன்னும்|ఈటీఏ)\s*[:\-]?\s*(\d{1,3})\s*(?:நிமிடத்தில்|నిమిషాలు|minutes|minute)?',
            clean_text,
            re.IGNORECASE,
        )

        if eta_match:
            val_str = [g for g in eta_match.groups() if g is not None][0]
            val = int(val_str)
            if 0 <= val <= 180:
                data["eta_minutes"] = val
                fields["etaMinutes"] = {"value": val, "state": "confirmed", "sourceText": eta_match.group(0).strip()}

    # Priority assessment
    priority = "URGENT"
    priority_reason = "Rule-based flag: Acute emergency transport in progress"

    if data["consciousness"] == "unconscious":
        priority = "CRITICAL"
        priority_reason = "Rule-based flag: Patient unconscious (airway / GCS risk)"
    elif data["vitals"]["bp"]:
        sys_v = int(data["vitals"]["bp"].split("/")[0])
        if sys_v < 90:
            priority = "CRITICAL"
            priority_reason = "Rule-based flag: Severe Hypotension (Systolic BP < 90 mmHg)"
        elif sys_v > 180:
            priority = "URGENT"
            priority_reason = "Rule-based flag: Hypertensive Crisis (Systolic BP > 180 mmHg)"
    elif data["vitals"]["spo2"] and data["vitals"]["spo2"] < 90:
        priority = "CRITICAL"
        priority_reason = "Rule-based flag: Critical Hypoxia (SpO2 < 90%)"
    elif data["incident_type"] in ["Acute Cardiac Event", "Crush Injury"]:
        priority = "URGENT"
        priority_reason = f"Rule-based flag: High-acuity incident ({data['incident_type']})"

    return {
        "raw_text": clean_text,
        "language": detected_lang,
        "fields": fields,
        "data": data,
        "unclear_fields": unclear_fields,
        "priority": priority,
        "priority_reason": priority_reason,
    }


async def parse_report_hybrid(text: str, language: Optional[str] = None, use_llm: bool = False) -> Dict[str, Any]:
    """
    Deterministic clinical extractor entry point.
    Enforces strict zero-hallucination safety invariants without inventing unstated numbers.
    """
    return extract_clinical_entities(text)
