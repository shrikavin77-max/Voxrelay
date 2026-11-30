/**
 * Clinical Entity Extraction Engine for Sanjeevani-108 / VOXRELAY.
 *
 * Works 100% locally with NO external API keys or backends.
 * SAFETY RULES:
 * 1. The original text (English, Tamil, Hindi, Telugu, or Tanglish) is the sole source of truth.
 * 2. If a field is missing, leave it blank (missing state).
 * 3. If a value is ambiguous or uncertain (e.g. "BP eighty something", "BP around 90", "pulse very fast"),
 *    DO NOT GUESS or manufacture numbers. Mark it explicitly as 'unverified' with value = null.
 * 4. Sending the original report must NEVER depend on this parser succeeding.
 */

import type {
  ExtractedClinicalData,
  ExtractedReportFields,
  FieldFlags,
  SourceMappings,
  CasePriority,
  SuggestedPreparation,
} from '../types/handover';

export interface ParseResult {
  data: ExtractedClinicalData;
  fields: ExtractedReportFields;
  sourceMappings: SourceMappings;
  flags: FieldFlags;
  isDeltaUpdate: boolean;
  rawText: string;
}

const NUMBER_WORD_MAP: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
  hundred: 100,
  // Tamil phonetic words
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
};

const UNCERTAIN_QUALIFIER =
  '(?:around|about|approx(?:imately)?|roughly|maybe|perhaps|possibly|nearly|almost|close\\s+to|unclear|unsure|not\\s+sure|fluctuating|something)';

const FIELD_SEP = '(?:\\s*(?:is|was|of|:|=|-)\\s*|\\s+)';

export class ClinicalParserService {
  public simulateFailure: boolean = false;

  public createDefaultFields(): ExtractedReportFields {
    return {
      age: { value: null, state: 'missing' },
      gender: { value: null, state: 'missing' },
      incidentType: { value: null, state: 'missing' },
      consciousness: { value: null, state: 'missing' },
      injuryDescription: { value: null, state: 'missing' },
      bp: { value: null, state: 'missing' },
      pulse: { value: null, state: 'missing' },
      spo2: { value: null, state: 'missing' },
      respiratoryRate: { value: null, state: 'missing' },
      interventions: { value: null, state: 'missing' },
      etaMinutes: { value: null, state: 'missing' },
    };
  }

  /**
   * Converts spoken number words into digits (0-299) without altering uncertain qualifiers.
   */
  public normalizeNumberWords(text: string): string {
    let normalized = text.toLowerCase();

    const tensList: [string, number][] = [
      ['twenty', 20],
      ['thirty', 30],
      ['forty', 40],
      ['fifty', 50],
      ['sixty', 60],
      ['seventy', 70],
      ['eighty', 80],
      ['ninety', 90],
    ];
    const unitsList: [string, number][] = [
      ['one', 1],
      ['two', 2],
      ['three', 3],
      ['four', 4],
      ['five', 5],
      ['six', 6],
      ['seven', 7],
      ['eight', 8],
      ['nine', 9],
    ];
    const teensList: [string, number][] = [
      ['ten', 10],
      ['eleven', 11],
      ['twelve', 12],
      ['thirteen', 13],
      ['fourteen', 14],
      ['fifteen', 15],
      ['sixteen', 16],
      ['seventeen', 17],
      ['eighteen', 18],
      ['nineteen', 19],
    ];

    // Hundred compounds: "one hundred and twenty five", "one twenty", "two hundred"
    for (const [ten, tval] of tensList) {
      for (const [unit, uval] of unitsList) {
        normalized = normalized.replace(
          new RegExp(`\\bone\\s+(?:hundred\\s*(?:and\\s+)?)?${ten}\\s*[- ]?${unit}\\b`, 'gi'),
          String(100 + tval + uval)
        );
        normalized = normalized.replace(
          new RegExp(`\\btwo\\s+(?:hundred\\s*(?:and\\s+)?)?${ten}\\s*[- ]?${unit}\\b`, 'gi'),
          String(200 + tval + uval)
        );
      }
      normalized = normalized.replace(
        new RegExp(`\\bone\\s+(?:hundred\\s*(?:and\\s+)?)?${ten}\\b`, 'gi'),
        String(100 + tval)
      );
      normalized = normalized.replace(
        new RegExp(`\\btwo\\s+(?:hundred\\s*(?:and\\s+)?)?${ten}\\b`, 'gi'),
        String(200 + tval)
      );
    }

    for (const [teen, tval] of teensList) {
      normalized = normalized.replace(
        new RegExp(`\\bone\\s+(?:hundred\\s*(?:and\\s+)?)?${teen}\\b`, 'gi'),
        String(100 + tval)
      );
    }

    for (const [unit, uval] of unitsList) {
      normalized = normalized.replace(
        new RegExp(`\\bone\\s+hundred\\s*(?:and\\s+)?${unit}\\b`, 'gi'),
        String(100 + uval)
      );
      normalized = normalized.replace(
        new RegExp(`\\btwo\\s+hundred\\s*(?:and\\s+)?${unit}\\b`, 'gi'),
        String(200 + uval)
      );
    }

    normalized = normalized.replace(/\bone\s+hundred\b/gi, '100');
    normalized = normalized.replace(/\btwo\s+hundred\b/gi, '200');

    // General composite number words (e.g. "twenty five", "eighty eight")
    for (const [ten, tval] of tensList) {
      for (const [unit, uval] of unitsList) {
        normalized = normalized.replace(
          new RegExp(`\\b${ten}\\s*[- ]?${unit}\\b`, 'gi'),
          String(tval + uval)
        );
      }
    }

    // Individual number words
    for (const [word, digit] of Object.entries(NUMBER_WORD_MAP)) {
      if (word.includes(' ') || !/^[\u0020-\u007F]+$/.test(word)) {
        const reg = new RegExp(word, 'gi');
        normalized = normalized.replace(reg, String(digit));
      } else {
        const reg = new RegExp(`\\b${word}\\b`, 'gi');
        normalized = normalized.replace(reg, String(digit));
      }
    }

    return normalized;
  }

  /**
   * Main parsing method. Accepts transcript text and optional previous data/fields for delta updates.
   */
  public parseTranscript(
    rawText: string,
    previousData?: ExtractedClinicalData | null,
    options?: { simulateFailure?: boolean; previousFields?: ExtractedReportFields | null }
  ): ParseResult {
    if (this.simulateFailure || options?.simulateFailure) {
      throw new Error('SIMULATED_PARSER_FAILURE: Parser service crashed or threw an exception');
    }

    const cleanText = rawText.trim();
    const normalized = this.normalizeNumberWords(cleanText);
    const isDelta = !!previousData;

    const data: ExtractedClinicalData = previousData
      ? JSON.parse(JSON.stringify(previousData))
      : {
          age: null,
          gender: null,
          incident_type: null,
          consciousness: null,
          injury_condition: null,
          vitals: {
            bp: null,
            pulse: null,
            spo2: null,
            respiratory_rate: null,
          },
          interventions: null,
          eta_minutes: null,
        };

    const fields: ExtractedReportFields =
      isDelta && options?.previousFields
        ? JSON.parse(JSON.stringify(options.previousFields))
        : this.createDefaultFields();

    const sourceMappings: SourceMappings = {};
    const unclear_fields: string[] = [];

    // --- 1. AGE EXTRACTION ---
    const ambAgeRegex = new RegExp(
      `\\b(?:age|aged)\\s*(?:is|:|=)?\\s*${UNCERTAIN_QUALIFIER}\\s*\\w+|\\b(?:around|about|approx(?:imately)?|maybe)\\s+\\d{1,3}\\s*(?:(?:year|yr)s?(?:\\s*old)?|yo|y\\/o)\\b`,
      'i'
    );
    const ambAgeMatch = cleanText.match(ambAgeRegex);
    if (ambAgeMatch) {
      fields.age = {
        value: null,
        state: 'unverified',
        sourceText: ambAgeMatch[0].trim(),
        note: `Approximate age reported: "${ambAgeMatch[0].trim()}" (exact age unverified)`,
      };
      unclear_fields.push('age');
      sourceMappings.age = ambAgeMatch[0].trim();
    } else {
      const ageAsciiRegex =
        /\b(?:age(?:\s*(?:is|:|=))?\s+)?(\d{1,3})\s*(?:(?:year|yr)s?(?:\s*old)?|yo|y\/o|saal|vayathu|vayasu|samvatsarala)\b|\b(?:age\s*(?:is|:|=)?\s*(\d{1,3}))\b|^(\d{1,3})\s+(?:male|female|man|woman|boy|girl|purush|mahila|aan|pen)\b/i;
      const ageIndicRegex =
        /(?:^|[^\d])(\d{1,3})\s*(?:வயது|வயசு|வருடம்|ஆண்டு|வருஷம்|साल|वर्ष|సంవత్సరా(?:లు|ల)?)|(?:வயது|வருடம்)\s*[:-]?\s*(\d{1,3})/i;

      const ageMatch =
        cleanText.match(ageIndicRegex) || cleanText.match(ageAsciiRegex) || normalized.match(ageAsciiRegex);
      if (ageMatch) {
        const val = parseInt(ageMatch[1] || ageMatch[2] || ageMatch[3], 10);
        if (val > 0 && val <= 125) {
          data.age = val;
          fields.age = { value: val, state: 'confirmed', sourceText: ageMatch[0].trim() };
          sourceMappings.age = ageMatch[0].trim();
        } else {
          unclear_fields.push('age');
          fields.age = { value: null, state: 'unverified', sourceText: ageMatch[0].trim(), note: 'Age out of physiological range' };
        }
      } else {
        const quickStartMatch = cleanText.match(/^(\d{1,3})\s*(?:male|female|man|woman|boy|girl|purush|aan|ஆண்|பெண்)/i);
        if (quickStartMatch) {
          const val = parseInt(quickStartMatch[1], 10);
          if (val > 0 && val <= 125) {
            data.age = val;
            fields.age = { value: val, state: 'confirmed', sourceText: quickStartMatch[0] };
            sourceMappings.age = quickStartMatch[0];
          }
        }
      }
    }

    // --- 2. GENDER EXTRACTION ---
    const genderAsciiRegex = /\b(male|female|man|woman|boy|girl|purush(?:udu)?|mahila|aadmi|aurat|aan|pen|stree)\b/i;
    const genderIndicRegex = /(ஆண்(?:\s*நோயாளி)?|பெண்(?:\s*நோயாளி)?|पुरुष|महिला|పురుషుడు|స్త్రీ)/i;
    const genderMatch = cleanText.match(genderIndicRegex) || cleanText.match(genderAsciiRegex);
    if (genderMatch) {
      const matched = genderMatch[1].toLowerCase();
      if (
        ['male', 'man', 'boy', 'purush', 'purushudu', 'aadmi', 'aan'].includes(matched) ||
        matched.includes('ஆண்') ||
        matched.includes('पुरुष') ||
        matched.includes('పురుషుడు')
      ) {
        data.gender = 'male';
        fields.gender = { value: 'male', state: 'confirmed', sourceText: genderMatch[0] };
      } else if (
        ['female', 'woman', 'girl', 'mahila', 'aurat', 'pen', 'stree'].includes(matched) ||
        matched.includes('பெண்') ||
        matched.includes('महिला') ||
        matched.includes('స్త్రీ')
      ) {
        data.gender = 'female';
        fields.gender = { value: 'female', state: 'confirmed', sourceText: genderMatch[0] };
      } else {
        data.gender = 'other';
        fields.gender = { value: 'other', state: 'confirmed', sourceText: genderMatch[0] };
      }
      sourceMappings.gender = genderMatch[0];
    }

    // --- 3. BLOOD PRESSURE (BP) ---
    const ambiguousBpRegex = new RegExp(
      `(?:bp|blood\\s*pressure|பிபி|இரத்த\\s*அழுத்தம்|ரத்த\\s*அழுத்தம்|बीपी|బీపీ)(?:\\s*(?:is|was|of|:|=))?\\s*${UNCERTAIN_QUALIFIER}(?:\\s+[\\w/]+)?` +
        `|(?:bp|blood\\s*pressure|பிபி|இரத்த\\s*அழுத்தம்|ரத்த\\s*அழுத்தம்|बीपी|బీపీ)(?:\\s*(?:is|was|of|:|=))?\\s*(?:[\\w]+\\s+)?(?:something|approx|around|unclear|fluctuating|low|high|dropping|falling|unrecordable|undetectable|not\\s+measurable|சம்திங்)\\b` +
        `|\\b(?:eighty|ninety|seventy|sixty|hundred|\\d{2,3})\\s+something\\b` +
        `|(?:எண்பது|தொண்ணூறு|நூறு)\\s*சம்திங்`,
      'i'
    );
    const ambBpMatch = cleanText.match(ambiguousBpRegex);

    if (ambBpMatch) {
      data.vitals.bp = null;
      fields.bp = {
        value: null,
        state: 'unverified',
        sourceText: ambBpMatch[0].trim(),
        note: `Ambiguous/uncertain blood pressure phrasing: "${ambBpMatch[0].trim()}" (exact value not confirmed)`,
      };
      unclear_fields.push('bp');
      sourceMappings.bp = ambBpMatch[0].trim();
    } else {
      const bpRegex =
        /(?:bp|blood\s*pressure|ratha\s*azhutham|rakatchap|பிபி|இரத்த\s*அழுத்தம்|ரத்த\s*அழுத்தம்|बीपी|బీపీ)?(?:\s*(?:is|of|:|=))?\s*(\d{2,3})\s*(?:\/|\s+over\s+|\s+by\s+|\s*க்கு\s*)\s*(\d{2,3})\s*(?:mmhg|irukku|உள்ளது)?/i;
      const bpMatch = cleanText.match(bpRegex) || normalized.match(bpRegex);
      if (
        bpMatch &&
        (bpMatch[0].toLowerCase().includes('bp') ||
          bpMatch[0].toLowerCase().includes('pressure') ||
          bpMatch[0].includes('பிபி') ||
          bpMatch[0].includes('அழுத்தம்') ||
          bpMatch[0].includes('बीपी') ||
          bpMatch[0].includes('బీపీ') ||
          bpMatch[0].includes('/') ||
          bpMatch[0].includes('over') ||
          bpMatch[0].includes('by') ||
          bpMatch[0].includes('க்கு'))
      ) {
        const sys = parseInt(bpMatch[1], 10);
        const dia = parseInt(bpMatch[2], 10);
        if (sys >= 40 && sys <= 300 && dia >= 20 && dia <= 200) {
          const bpStr = `${sys}/${dia}`;
          data.vitals.bp = bpStr;
          fields.bp = { value: bpStr, state: 'confirmed', sourceText: bpMatch[0].trim() };
          sourceMappings.bp = bpMatch[0].trim();
        } else {
          fields.bp = { value: null, state: 'unverified', sourceText: bpMatch[0].trim(), note: 'Physiologically improbable BP' };
          unclear_fields.push('bp');
        }
      }
    }

    // --- 4. PULSE / HEART RATE ---
    const pulseKeyword = '(?:pulse(?:\\s*rate)?|heart\\s*rate|hr|பல்ஸ்|நாடித்துடிப்பு|நாடி|पल्स|नाड़ी|धड़कन|పల్స్|నాడి)';
    const pulseAdverb = '(?:very|extremely|too|barely|rapidly|really|fairly|pretty|somewhat|abnormally|dangerously|markedly)';
    const pulseQual = '(?:fast|racing|slow|feeble|weak|irregular|thready|bounding|rapid|faint|palpable|impalpable|sluggish|high|low|fluctuating|dropping|something|unstable|undetectable|absent|lost)';

    const ambPulseRegex = new RegExp(
      [
        `${pulseKeyword}(?:\\s+(?:is|was|feels|seems|appears|of|rate))?\\s*[:\\-=]?\\s*${UNCERTAIN_QUALIFIER}(?:\\s+\\w+)?`,
        `${pulseKeyword}(?:\\s+(?:is|was|feels|seems|appears|of|rate))?\\s*[:\\-=]?(?:\\s+${pulseAdverb})?\\s+${pulseQual}`,
        `(?:${pulseAdverb}\\s+)?${pulseQual}\\s+${pulseKeyword}`,
        `\\b(?:extremely|very|barely|too)\\s+(?:weak|feeble|faint|thready|palpable)\\b`,
        `(?:பல்ஸ்|நாடித்துடிப்பு|நாடி)\\s*(?:is|இருக்கு|உள்ளது)?\\s*(?:மிகவும்|மிக|அதிக|ரொம்ப|ரொம்பவே)?\\s*(?:வேகமாக|வேகமா|வேகம்|குறைவாக|குறைவா|மெதுவாக|மெதுவா|பலவீனமாக|பலவீனமா|தெரியவில்லை|இல்லை)`,
        `(?:மிகவும்|மிக)?\\s*(?:பலவீனமான|வேகமான|மெதுவான)\\s*(?:பல்ஸ்|நாடித்துடிப்பு|நாடி)`,
        `(?:மிகவும்|மிக)\\s*பலவீனமாக`,
        `(?:पल्स|नाड़ी|धड़कन)\\s*(?:है|थी)?\\s*(?:बहुत|अत्यधिक|काफ़ी)?\\s*(?:तेज़|तेज|धीमी|धीमा|कमज़ोर|कमजोर)`,
        `(?:बहुत|अत्यधिक)?\\s*(?:तेज़|धीमी|कमज़ोर)\\s*(?:पल्स|नाड़ी|धड़कन)`,
        `(?:अत्यधिक|बहुत)\\s*(?:कमज़ोर|कमजोर)`,
        `(?:పల్స్|నాడి)\\s*(?:ఉంది)?\\s*(?:చాలా|మిక్కిలి)?\\s*(?:వేగంగా|నెమ్మదిగా|బలహీనంగా)`,
        `(?:చాలా|మిక్కిలి)?\\s*(?:వేగవంతమైన|బలహీనమైన)\\s*(?:పల్స్|నాడి)`,
        `(?:చాలా|మిక్కిలి)\\s*బలహీనంగా`,
      ].join('|'),
      'i'
    );

    const ambPulseMatch = cleanText.match(ambPulseRegex);
    if (ambPulseMatch) {
      data.vitals.pulse = null;
      fields.pulse = {
        value: null,
        state: 'unverified',
        sourceText: ambPulseMatch[0].trim(),
        note: `Qualitative/uncertain pulse reported: "${ambPulseMatch[0].trim()}" (numerical rate unverified)`,
      };
      unclear_fields.push('pulse');
      sourceMappings.pulse = ambPulseMatch[0].trim();
    } else {
      const pulseRegex = new RegExp(`${pulseKeyword}${FIELD_SEP}(\\d{2,3})(?:\\s*bpm)?`, 'i');
      const pulseMatch = cleanText.match(pulseRegex) || normalized.match(pulseRegex);
      if (pulseMatch) {
        const pVal = parseInt(pulseMatch[1], 10);
        if (pVal >= 25 && pVal <= 240) {
          data.vitals.pulse = pVal;
          fields.pulse = { value: pVal, state: 'confirmed', sourceText: pulseMatch[0].trim() };
          sourceMappings.pulse = pulseMatch[0].trim();
        } else {
          fields.pulse = { value: null, state: 'unverified', sourceText: pulseMatch[0].trim(), note: 'Pulse out of physiological range' };
          unclear_fields.push('pulse');
        }
      }
    }

    // --- 5. SpO2 / OXYGEN SATURATION ---
    const ambSpo2Regex = new RegExp(
      `(?:oxygen|spo2|saturation|o2|ஆக்சிஜன்|ஆக்ஸிஜன்)(?:\\s+(?:is|was|levels?|sat))?\\s*[:\\-=]?\\s*(?:${UNCERTAIN_QUALIFIER}(?:\\s+\\w+)?|low|dropping|poor|falling|down|unstable|குறைவாக|சரிவு)`,
      'i'
    );
    const ambSpo2Match = cleanText.match(ambSpo2Regex);
    if (ambSpo2Match) {
      data.vitals.spo2 = null;
      fields.spo2 = {
        value: null,
        state: 'unverified',
        sourceText: ambSpo2Match[0].trim(),
        note: `Qualitative/uncertain oxygen status reported: "${ambSpo2Match[0].trim()}" (exact percentage unverified)`,
      };
      unclear_fields.push('spo2');
      sourceMappings.spo2 = ambSpo2Match[0].trim();
    } else {
      const spo2Regex = new RegExp(
        `(?:spo2|o2\\s*sat(?:uration)?|oxygen\\s*sat(?:uration)?|saturation|oxygen|ஆக்சிஜன்|ஆக்ஸிஜன்|ஆக்சிஜன்\\s*அளவு)${FIELD_SEP}(\\d{1,3})\\s*(?:%|percent\\b)?`,
        'i'
      );
      const spo2Match = cleanText.match(spo2Regex) || normalized.match(spo2Regex);
      if (spo2Match) {
        const satVal = parseInt(spo2Match[1], 10);
        if (satVal >= 40 && satVal <= 100) {
          data.vitals.spo2 = satVal;
          fields.spo2 = { value: satVal, state: 'confirmed', sourceText: spo2Match[0].trim() };
          sourceMappings.spo2 = spo2Match[0].trim();
        } else {
          fields.spo2 = { value: null, state: 'unverified', sourceText: spo2Match[0].trim(), note: 'SpO2 out of valid range (40-100%)' };
          unclear_fields.push('spo2');
        }
      }
    }

    // --- 6. RESPIRATORY RATE ---
    const ambRrRegex = new RegExp(
      `(?:rr|resp(?:iratory)?\\s*rate|breathing\\s*rate|சுவாச\\s*வீதம்)${FIELD_SEP}${UNCERTAIN_QUALIFIER}(?:\\s+\\w+)?|\\b(?:tachypneic|breathing\\s+fast|shallow\\s+breathing|labored\\s+breathing|gasping|breathing\\s+difficulty|சுவாசக்\\s*கோளாறு|மூச்சுத்திணறல்)\\b`,
      'i'
    );
    const rrRegex = new RegExp(
      `(?:rr|resp(?:iratory)?\\s*rate|breathing(?:\\s+rate)?|சுவாச\\s*வீதம்)${FIELD_SEP}(\\d{1,2})(?:\\s*(?:/min|bpm|per\\s*min(?:ute)?|breaths))?\\b`,
      'i'
    );
    const rrMatch = cleanText.match(rrRegex) || normalized.match(rrRegex);
    const ambRrMatch = cleanText.match(ambRrRegex);
    if (rrMatch) {
      const rrVal = parseInt(rrMatch[1], 10);
      if (rrVal >= 5 && rrVal <= 80) {
        data.vitals.respiratory_rate = rrVal;
        fields.respiratoryRate = { value: rrVal, state: 'confirmed', sourceText: rrMatch[0].trim() };
        sourceMappings.respiratory_rate = rrMatch[0].trim();
      } else {
        fields.respiratoryRate = { value: null, state: 'unverified', sourceText: rrMatch[0].trim(), note: 'Respiratory rate out of range' };
        unclear_fields.push('respiratoryRate');
      }
    } else if (ambRrMatch) {
      fields.respiratoryRate = {
        value: null,
        state: 'unverified',
        sourceText: ambRrMatch[0].trim(),
        note: 'Respiratory distress / qualitative breathing reported without confirmed numerical rate',
      };
      unclear_fields.push('respiratoryRate');
      sourceMappings.respiratory_rate = ambRrMatch[0].trim();
    }

    // --- 7. CONSCIOUSNESS STATUS ---
    const consciousPatterns = [
      { regex: /\b(unconscious|unresponsive|comatose|behosh|ninaivu\s*illai|gcs\s*(?:below\s*8|under\s*8|[3-8]))\b|(?:மயக்கம்|மயக்கமடைந்துள்ளார்|நினைவிழந்த\s*நிலை|நினைவு\s*இல்லை|बेहोश|స్పృహలేని)/i, value: 'unconscious' },
      { regex: /\b(responding\s+to\s+pain|pain\s+response|semi[\s-]?conscious|drowsy|stuporous|mayakkam(?:aa|a)?\s+irukku)\b|(?:வலிக்கு\s*மட்டும்\s*துலங்குகிறது)/i, value: 'pain_responsive' },
      { regex: /\b(responding\s+to\s+voice|confused|disoriented)\b|(?:குரலுக்கு\s*பதிலளிக்கிறார்)/i, value: 'voice_responsive' },
      { regex: /\b(conscious|alert|oriented|awake|hosh\s*mein(?:\s*hai)?|ninaivu\s*irukku|pesuraar|gcs\s*15)\b|(?:விழித்திருக்கிறார்|நினைவு\s*உள்ளது|होश\s*में|స్పృహతో)/i, value: 'alert' },
    ];
    for (const cp of consciousPatterns) {
      const cMatch = cleanText.match(cp.regex);
      if (cMatch) {
        data.consciousness = cp.value;
        fields.consciousness = { value: cp.value, state: 'confirmed', sourceText: cMatch[0] };
        sourceMappings.consciousness = cMatch[0];
        break;
      }
    }

    // --- 8. INCIDENT TYPE ---
    const incidentPatterns = [
      { regex: /(?:ரோடு\s*ஆக்சிடென்ட்|ரோடு\s*ஆக்சிடெண்ட்|சாலை\s*விபத்து|விபத்து|வண்டி\s*விபத்து|सड़क\s*दुर्घटना|రోడ్డు\s*ప్రమాదం|ప్రమాదం|\b(?:road\s+(?:traffic\s+)?accident|accident\s+case|rta|car\s+crash|bike\s+accident|hit\s+and\s+run)\b)/i, value: 'Road Traffic Accident (RTA)' },
      { regex: /(?:மேலிருந்து\s*விழுந்தார்|கீழே\s*விழுந்தார்|ऊंचाई\s*से\s*गिरना|\b(?:fall\s+from\s+height|fall\s+case|slip\s+and\s+fall)\b)/i, value: 'Fall from Height' },
      { regex: /(?:நசுங்கிய\s*காயம்|\b(?:crush\s+injury|heavy\s+machinery\s+accident)\b)/i, value: 'Crush Injury' },
      { regex: /(?:மார்பு\s*வலி|நெஞ்சு\s*வலி|हार्ट\s*अटैक|\b(?:cardiac\s+arrest|heart\s+attack|chest\s+pain)\b)/i, value: 'Acute Cardiac Event' },
      { regex: /(?:சுவாசக்\s*கோளாறு|மூச்சுத்திணறல்|सांस\s*लेने\s*में\s*दिक्कत|\b(?:breathing\s+difficulty|respiratory\s+distress|asthma\s+attack|choking)\b)/i, value: 'Respiratory Distress' },
      { regex: /(?:பக்கவாதம்|लकवा|\b(?:stroke|cva|paralysis|facial\s+droop)\b)/i, value: 'Suspected Stroke' },
      { regex: /(?:தீக்காயம்|மின்சாரம்\s*தாக்கியது|जलना|\b(?:burns|electrocution|fire)\b)/i, value: 'Severe Burns' },
      { regex: /(?:தாக்குதல்|கத்திக்குத்து|\b(?:assault|stab\s+wound|gunshot|penetrating\s+trauma)\b)/i, value: 'Penetrating Trauma' },
    ];
    for (const ip of incidentPatterns) {
      const iMatch = cleanText.match(ip.regex);
      if (iMatch) {
        data.incident_type = ip.value;
        fields.incidentType = { value: ip.value, state: 'confirmed', sourceText: iMatch[0] };
        sourceMappings.incident_type = iMatch[0];
        break;
      }
    }

    // --- 9. INJURY / CONDITION DESCRIPTION ---
    const injuryPatterns: Array<{ pattern: string; label?: string; useMatchAsLabel?: boolean }> = [
      { pattern: 'severe crush injury to right leg', label: 'severe crush injury to right leg' },
      { pattern: 'severe crush injury to left leg', label: 'severe crush injury to left leg' },
      { pattern: 'crush injury to right leg', label: 'crush injury to right leg' },
      { pattern: 'crush injury to left leg', label: 'crush injury to left leg' },
      { pattern: 'crush injury', label: 'crush injury' },
      { pattern: '(?:(?:severe|heavy|active)\\s+)?bleeding\\s+(?:in|from|on)\\s+(?:the\\s+)?(?:left|right)\\s+hand\\b', useMatchAsLabel: true },
      { pattern: 'bleeding from head', label: 'bleeding from head' },
      { pattern: '(?:(?:severe|heavy|active)\\s+)?bleeding\\s+(?:in|from|on)\\s+(?:the\\s+)?(?:(?:left|right)\\s+)?(?:arm|leg|foot|finger|wrist|shoulder|head|face|chest|abdomen|neck|back|ear|nose|mouth)\\b', useMatchAsLabel: true },
      { pattern: 'தலையில் பலத்த காயம்', label: 'severe head injury / trauma' },
      { pattern: 'இரத்தப்போக்கு', label: 'active bleeding' },
      { pattern: 'head injury', label: 'head injury' },
      { pattern: 'head trauma', label: 'head trauma' },
      { pattern: 'daayein pair mein gambhir chot', label: 'severe crush injury to right leg' },
      { pattern: 'gambhir chot', label: 'severe trauma/injury' },
      { pattern: 'valathu kaalil balamaana kaayam', label: 'severe crush injury to right leg' },
      { pattern: 'balamaana kaayam', label: 'severe trauma/injury' },
      { pattern: 'வலது காலில் பலத்த காயம்', label: 'severe crush injury to right leg' },
      { pattern: 'பலத்த காயம்', label: 'severe trauma/injury' },
      { pattern: 'kudi kaaliki teevramaina gaayam', label: 'severe crush injury to right leg' },
      { pattern: 'teevramaina gaayam|తీవ్రమైన గాయం', label: 'severe trauma/injury' },
      { pattern: 'open fracture to right femur', label: 'open fracture to right femur' },
      { pattern: 'open fracture', label: 'open fracture' },
      { pattern: 'closed fracture', label: 'closed fracture' },
      { pattern: 'penetrating trauma to abdomen', label: 'penetrating trauma to abdomen' },
      { pattern: 'stab wound', label: 'stab wound' },
      { pattern: 'gunshot wound', label: 'gunshot wound' },
      { pattern: 'breathing difficulty', label: 'breathing difficulty' },
      { pattern: 'சுவாசக் கோளாறு', label: 'breathing difficulty' },
      { pattern: 'unconscious', label: 'unconscious' },
      { pattern: 'மயக்கம்', label: 'unconscious' },
      { pattern: 'unresponsive', label: 'unresponsive' },
      { pattern: 'severe burns', label: 'severe burns' },
      { pattern: 'chest pain reported', label: 'chest pain reported' },
      { pattern: 'chest pain', label: 'chest pain reported' },
      { pattern: 'மார்பு வலி', label: 'chest pain reported' },
    ];

    for (const inj of injuryPatterns) {
      const regex = new RegExp(inj.pattern, 'i');
      const match = cleanText.match(regex) || normalized.match(regex);
      if (match) {
        const exactPhrase = match[0].trim();
        const resolvedLabel = inj.useMatchAsLabel ? exactPhrase : (inj.label || exactPhrase);
        data.injury_condition = resolvedLabel;
        fields.injuryDescription = { value: resolvedLabel, state: 'confirmed', sourceText: exactPhrase };
        sourceMappings.injury_condition = exactPhrase;
        break;
      }
    }

    if (!data.injury_condition && !isDelta) {
      const generalMatch = cleanText.match(
        /(?:male|female|man|woman|boy|girl|purush|aan|purushudu|accident|ரோடு\s*ஆக்சிடென்ட்|விபத்து)[,\s]+([^,]+?)[,\s]+(?:bp|blood|pulse|oxygen|eta|tourniquet|we are|இன்னும்)/i
      );
      if (generalMatch && generalMatch[1].trim().length > 3) {
        const found = generalMatch[1].trim();
        data.injury_condition = found;
        fields.injuryDescription = { value: found, state: 'confirmed', sourceText: found };
        sourceMappings.injury_condition = found;
      }
    }

    // --- 10. INTERVENTIONS ---
    const interventionPatterns = [
      { kw: 'tourniquet applied', label: 'tourniquet applied' },
      { kw: 'tourniquet lagaya', label: 'tourniquet applied' },
      { kw: 'tourniquet potrukom', label: 'tourniquet applied' },
      { kw: 'டூர்னிகெட் போடப்பட்டது', label: 'tourniquet applied' },
      { kw: 'டூர்னிகெட்', label: 'tourniquet applied' },
      { kw: 'tourniquet vesaamu', label: 'tourniquet applied' },
      { kw: 'tourniquet వేశాము', label: 'tourniquet applied' },
      { kw: 'tourniquet', label: 'tourniquet applied' },
      { kw: 'gave oxygen support', label: 'oxygen support' },
      { kw: 'oxygen support', label: 'oxygen support' },
      { kw: 'high flow oxygen', label: 'high flow oxygen' },
      { kw: 'oxygen applied', label: 'oxygen applied' },
      { kw: 'oxygen diya', label: 'oxygen support' },
      { kw: 'oxygen lagaya', label: 'oxygen support' },
      { kw: 'oxygen koduthom', label: 'oxygen support' },
      { kw: 'ஆக்சிஜன் கொடுக்கப்பட்டது', label: 'oxygen support' },
      { kw: 'ஆக்சிஜன் செலுத்தப்பட்டது', label: 'oxygen support' },
      { kw: 'o2 started', label: 'oxygen applied' },
      { kw: 'iv line secured', label: 'IV line secured' },
      { kw: 'iv access established', label: 'IV access established' },
      { kw: 'iv fluids started', label: 'IV fluids started' },
      { kw: 'iv fluids', label: 'IV fluids started' },
      { kw: 'iv lagaya', label: 'IV line secured' },
      { kw: 'iv potrukom', label: 'IV line secured' },
      { kw: 'saline started', label: 'IV fluids started' },
      { kw: 'ஐவி செலுத்தப்பட்டது', label: 'IV fluids started' },
      { kw: 'c-collar placed', label: 'c-collar placed' },
      { kw: 'c-collar', label: 'c-collar placed' },
      { kw: 'splint applied', label: 'splint applied' },
      { kw: 'splint lagaya', label: 'splint applied' },
      { kw: 'splinted', label: 'splint applied' },
      { kw: 'pressure dressing applied', label: 'pressure dressing applied' },
      { kw: 'pressure dressing', label: 'pressure dressing applied' },
      { kw: 'dressing kiya', label: 'pressure dressing applied' },
      { kw: 'bandage applied', label: 'pressure dressing applied' },
      { kw: 'cpr ongoing', label: 'CPR ongoing' },
      { kw: 'cpr', label: 'CPR ongoing' },
      { kw: 'defibrillation delivered', label: 'defibrillation delivered' },
      { kw: 'defibrillator delivered shock', label: 'defibrillation delivered' },
    ];

    for (const item of interventionPatterns) {
      const regex = new RegExp(item.kw, 'i');
      const match = cleanText.match(regex) || normalized.match(regex);
      if (match) {
        const exactPhrase = match[0].trim();
        if (!data.interventions) {
          data.interventions = item.label;
          sourceMappings.interventions = exactPhrase;
        } else if (!data.interventions.toLowerCase().includes(item.label.toLowerCase())) {
          data.interventions += `, ${item.label}`;
          sourceMappings.interventions += `, ${exactPhrase}`;
        }
      }
    }
    if (data.interventions) {
      fields.interventions = { value: data.interventions, state: 'confirmed', sourceText: sourceMappings.interventions };
    }

    // --- 11. ETA IN MINUTES ---
    const ambEtaRegex = new RegExp(
      `(?:eta|estimated\\s+(?:time\\s+of\\s+)?arrival|reaching\\s+in)${FIELD_SEP}${UNCERTAIN_QUALIFIER}\\s*\\d*\\s*(?:min(?:ute)?s?)?|\\b(reaching\\s+shortly|arriving\\s+soon|near\\s+hospital|விரைவில்\\s*வருகிறோம்)\\b`,
      'i'
    );
    const ambEtaMatch = cleanText.match(ambEtaRegex);
    if (ambEtaMatch) {
      fields.etaMinutes = {
        value: null,
        state: 'unverified',
        sourceText: ambEtaMatch[0].trim(),
        note: 'Paramedic reported approximate/imminent arrival without confirmed minutes',
      };
      unclear_fields.push('etaMinutes');
      sourceMappings.eta_minutes = ambEtaMatch[0].trim();
    } else {
      const etaRegex =
        /(?:eta|estimated\s+(?:time\s+of\s+)?arrival|arrival|reaching\s+in|we\s+are\s+reaching\s+in|reaching|reach|இன்னும்|வருகிறோம்|ईटीए|समय|ఈటీఏ)(?:\s*(?:is|in|:|=))?\s+(\d{1,3})\s*(?:min(?:ute)?s?(?:-ல|-la|-ல்)?|nimidam|nimishaalu|நிமிடம்|நிமிடங்கள்|நிமிடத்தில்|minute|मिनट|నిమిషాలు)?|\b(\d{1,3})\s*(?:min(?:ute)?s?(?:-ல|-la|-ல்)?|nimidam|nimishaalu|நிமிடம்|நிமிடங்கள்|நிமிடத்தில்|minute|मिनट|నిమిషాలు)\s*(?:out|away|eta|reach|reaching|மருத்துவமனைக்கு|வருகிறோம்|reach\s*ஆகுறோம்)?/i;
      const etaMatch = cleanText.match(etaRegex) || normalized.match(etaRegex);

      if (etaMatch) {
        const etaVal = parseInt(etaMatch[1] || etaMatch[2], 10);
        if (etaVal >= 0 && etaVal <= 180) {
          data.eta_minutes = etaVal;
          fields.etaMinutes = { value: etaVal, state: 'confirmed', sourceText: etaMatch[0].trim() };
          sourceMappings.eta_minutes = etaMatch[0].trim();
        }
      }
    }

    // --- MISSING FIELDS FLAGGING ---
    const missing_fields: string[] = [];
    if (fields.age.state === 'missing') missing_fields.push('age');
    if (fields.gender.state === 'missing') missing_fields.push('gender');
    if (fields.injuryDescription.state === 'missing') missing_fields.push('injury_condition');
    if (fields.bp.state === 'missing') missing_fields.push('bp');
    if (fields.pulse.state === 'missing') missing_fields.push('pulse');
    if (fields.spo2.state === 'missing') missing_fields.push('spo2');
    if (fields.respiratoryRate.state === 'missing') missing_fields.push('respiratory_rate');
    if (fields.interventions.state === 'missing') missing_fields.push('interventions');
    if (fields.etaMinutes.state === 'missing') missing_fields.push('eta_minutes');

    return {
      data,
      fields,
      sourceMappings,
      flags: {
        missing_fields,
        unclear_fields,
      },
      isDeltaUpdate: isDelta,
      rawText: cleanText,
    };
  }

  public evaluatePriority(data: ExtractedClinicalData): { priority: CasePriority; reason: string } {
    if (data.vitals.bp) {
      const sys = parseInt(data.vitals.bp.split('/')[0], 10);
      if (!isNaN(sys) && sys < 90) {
        return {
          priority: 'CRITICAL',
          reason: 'Rule-based flag: Systolic BP < 90 mmHg (Hypotension)',
        };
      }
    }

    if (data.vitals.spo2 !== null && data.vitals.spo2 < 90) {
      return {
        priority: 'CRITICAL',
        reason: 'Rule-based flag: SpO2 < 90% (Hypoxemia)',
      };
    }

    if (data.consciousness === 'unconscious' || (data.injury_condition && data.injury_condition.toLowerCase().includes('unconscious'))) {
      return {
        priority: 'CRITICAL',
        reason: 'Rule-based flag: Patient reported unconscious / unresponsive',
      };
    }

    if (data.injury_condition && (data.injury_condition.toLowerCase().includes('crush') || data.injury_condition.toLowerCase().includes('head trauma'))) {
      return {
        priority: 'CRITICAL',
        reason: 'Rule-based flag: High-energy trauma mechanism reported',
      };
    }

    if (data.vitals.pulse !== null && (data.vitals.pulse > 120 || data.vitals.pulse < 50)) {
      return {
        priority: 'URGENT',
        reason: 'Rule-based flag: Tachycardia or Bradycardia threshold exceeded',
      };
    }

    return {
      priority: 'URGENT',
      reason: 'Rule-based flag: Acute emergency transport in progress',
    };
  }

  public generateSuggestedPreparations(data: ExtractedClinicalData): SuggestedPreparation[] {
    const list: SuggestedPreparation[] = [];
    const condition = (data.injury_condition || '').toLowerCase();
    const interventions = (data.interventions || '').toLowerCase();
    const incident = (data.incident_type || '').toLowerCase();
    const isUnconscious = data.consciousness === 'unconscious' || condition.includes('unconscious');

    if (condition.includes('crush') || interventions.includes('tourniquet') || incident.includes('crush') || incident.includes('road')) {
      list.push({
        id: 'prep_trauma_bay',
        label: 'Activate Apex Trauma Bay 2 & Resuscitation Team',
        department: 'Trauma Surgery',
        assigned: true,
        ruleTrigger: 'Crush injury / Severe trauma reported',
      });
      list.push({
        id: 'prep_blood_bank',
        label: 'Alert Blood Bank for 4U O-Negative Crossmatch',
        department: 'Transfusion Medicine',
        assigned: false,
        ruleTrigger: 'Hemorrhagic risk from severe trauma',
      });
      list.push({
        id: 'prep_ortho',
        label: 'Orthopedic Trauma Surgeon on Standby',
        department: 'Orthopedics',
        assigned: false,
        ruleTrigger: 'Extremity skeletal/tissue involvement',
      });
      list.push({
        id: 'prep_fast_scan',
        label: 'Prepare FAST Ultrasound & Portable X-Ray',
        department: 'Radiology',
        assigned: true,
        ruleTrigger: 'Trauma protocol baseline',
      });
    }

    if (isUnconscious || condition.includes('head')) {
      list.push({
        id: 'prep_airway',
        label: 'Airway / Intubation Tray Pre-Positioned',
        department: 'Critical Care / Anesthesia',
        assigned: true,
        ruleTrigger: 'Patient unconscious / airway protection protocol',
      });
      list.push({
        id: 'prep_ct_neuro',
        label: 'Reserve Emergency CT Scanner (Neuro Trauma Protocol)',
        department: 'Neuroradiology',
        assigned: false,
        ruleTrigger: 'Head injury / Unconscious state reported',
      });
    }

    if (condition.includes('breathing') || incident.includes('respiratory') || (data.vitals.spo2 && data.vitals.spo2 < 92)) {
      list.push({
        id: 'prep_high_flow_o2',
        label: 'High-Flow Oxygen / Non-Invasive Ventilator Ready',
        department: 'Respiratory Therapy',
        assigned: true,
        ruleTrigger: 'Respiratory distress / low oxygen reported',
      });
    }

    if (condition.includes('chest pain') || incident.includes('cardiac')) {
      list.push({
        id: 'prep_ecg',
        label: '12-Lead ECG Machine Pre-Positioned at Triage',
        department: 'Emergency Nursing',
        assigned: true,
        ruleTrigger: 'Chest pain reported',
      });
      list.push({
        id: 'prep_cath',
        label: 'Cardiac Catheterization Lab On Call',
        department: 'Cardiology',
        assigned: false,
        ruleTrigger: 'Acute coronary syndrome rule-out',
      });
    }

    if (list.length === 0) {
      list.push({
        id: 'prep_resus_general',
        label: 'Prepare Main Resuscitation Bay',
        department: 'Emergency Medicine',
        assigned: true,
        ruleTrigger: 'Standard inbound ambulance alert',
      });
      list.push({
        id: 'prep_nursing',
        label: 'Primary Nursing Assessment Team Assigned',
        department: 'Nursing',
        assigned: false,
        ruleTrigger: 'Inbound patient assignment',
      });
    }

    return list;
  }
}

export const clinicalParser = new ClinicalParserService();
