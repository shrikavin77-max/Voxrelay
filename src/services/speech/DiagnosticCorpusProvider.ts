/**
 * Diagnostic Emergency Speech Corpus Provider for Sanjeevani-108.
 * Provides verifiable ground-truth emergency scenarios in Tamil, Tanglish,
 * English, Hindi, and Telugu for automated testing, benchmarks, and offline demonstrations.
 */

import type { LanguageCode } from '../../types/handover';
import type {
  AsrProviderCapabilities,
  ISpeechRecognitionProvider,
  SpeechListenOptions,
  SpeechRecognitionCallbacks,
} from './types';

export interface EmergencyScenario {
  id: string;
  name: string;
  language: LanguageCode;
  category:
    | 'tamil_pure'
    | 'tanglish_mixed'
    | 'english_pure'
    | 'hindi_pure'
    | 'telugu_pure'
    | 'fast_speech'
    | 'noisy_ambulance'
    | 'ambiguous_vitals'
    | 'permission_denial'
    | 'network_interruption'
    | 'non_blocking_send'
    | 'hospital_two_way';
  groundTruth: string;
  audioSimulatedDurationSeconds: number;
  expectedEntities: {
    age?: number;
    gender?: 'male' | 'female' | 'other';
    bp?: string | null;
    bpState?: 'confirmed' | 'unverified' | 'missing';
    pulse?: number | null;
    etaMinutes?: number;
  };
}

export const EMERGENCY_SCENARIOS: EmergencyScenario[] = [
  {
    id: 'scen_1_tamil_pure',
    name: '1. Tamil Pure: Acute Road Accident',
    language: 'ta-IN',
    category: 'tamil_pure',
    groundTruth:
      '45 வயது ஆண் நோயாளி. ரோடு ஆக்சிடென்ட். BP 80/50. பல்ஸ் 110. இன்னும் 8 நிமிடத்தில் மருத்துவமனைக்கு வருகிறோம்.',
    audioSimulatedDurationSeconds: 6,
    expectedEntities: {
      age: 45,
      gender: 'male',
      bp: '80/50',
      bpState: 'confirmed',
      pulse: 110,
      etaMinutes: 8,
    },
  },
  {
    id: 'scen_2_english_pure',
    name: '2. English Pure: Severe Trauma',
    language: 'en-IN',
    category: 'english_pure',
    groundTruth:
      '45 male accident case bp 80/50 pulse 110 oxygen 92 we are reaching in 8 minutes',
    audioSimulatedDurationSeconds: 5,
    expectedEntities: {
      age: 45,
      gender: 'male',
      bp: '80/50',
      bpState: 'confirmed',
      pulse: 110,
      etaMinutes: 8,
    },
  },
  {
    id: 'scen_3_tanglish',
    name: '3. Tamil-English Mixed Speech (Tanglish)',
    language: 'ta-IN',
    category: 'tanglish_mixed',
    groundTruth:
      '45 வயது male patient, severe road accident, BP 80 over 50, pulse 110, oxygen 92, hospital-க்கு 8 minutes-ல reach ஆகுறோம்.',
    audioSimulatedDurationSeconds: 7,
    expectedEntities: {
      age: 45,
      gender: 'male',
      bp: '80/50',
      bpState: 'confirmed',
      pulse: 110,
      etaMinutes: 8,
    },
  },
  {
    id: 'scen_4_hindi',
    name: '4. Hindi Pure: Road Accident',
    language: 'hi-IN',
    category: 'hindi_pure',
    groundTruth:
      '35 साल का पुरुष, सड़क दुर्घटना, बीपी 80/50, पल्स 110, tourniquet लगाया है, ईटीए 12 मिनट।',
    audioSimulatedDurationSeconds: 6,
    expectedEntities: {
      age: 35,
      gender: 'male',
      bp: '80/50',
      bpState: 'confirmed',
      pulse: 110,
      etaMinutes: 12,
    },
  },
  {
    id: 'scen_5_telugu',
    name: '5. Telugu Pure: Crush Injury',
    language: 'te-IN',
    category: 'telugu_pure',
    groundTruth:
      '35 సంవత్సరాల పురుషుడు, తీవ్రమైన గాయం, BP 80/50, tourniquet వేశాము, ETA 12 నిమిషాలు.',
    audioSimulatedDurationSeconds: 6,
    expectedEntities: {
      age: 35,
      gender: 'male',
      bp: '80/50',
      bpState: 'confirmed',
      etaMinutes: 12,
    },
  },
  {
    id: 'scen_6_fast_speech',
    name: '6. Fast Urgent Speech Under Pressure',
    language: 'ta-IN',
    category: 'fast_speech',
    groundTruth:
      'அவசரம் அவசரம்! நோயாளி unconscious, தலையில் பலத்த காயம், BP 80/50, 5 நிமிடத்தில் வருகிறோம்.',
    audioSimulatedDurationSeconds: 4,
    expectedEntities: {
      bp: '80/50',
      bpState: 'confirmed',
      etaMinutes: 5,
    },
  },
  {
    id: 'scen_7_siren_noise',
    name: '7. Background Ambulance Siren Noise',
    language: 'en-IN',
    category: 'noisy_ambulance',
    groundTruth:
      'Ambulance 108 en route, severe head injury, BP 80/50, heavy siren interference, ETA 7 minutes.',
    audioSimulatedDurationSeconds: 6,
    expectedEntities: {
      bp: '80/50',
      bpState: 'confirmed',
      etaMinutes: 7,
    },
  },
  {
    id: 'scen_8_ambiguous',
    name: '8. Ambiguous Values: BP Eighty Something',
    language: 'ta-IN',
    category: 'ambiguous_vitals',
    groundTruth:
      '40 வயது ஆண், விபத்து, BP eighty something, பல்ஸ் வேகமாக உள்ளது, ETA 10 நிமிடங்கள்.',
    audioSimulatedDurationSeconds: 6,
    expectedEntities: {
      age: 40,
      gender: 'male',
      bp: null,
      bpState: 'unverified',
      etaMinutes: 10,
    },
  },
  {
    id: 'scen_9_mic_denied',
    name: '9. Microphone Permission Denied Fallback',
    language: 'en-IN',
    category: 'permission_denial',
    groundTruth:
      'Microphone access blocked. Paramedic seamlessly switched to fast natural-language typing fallback.',
    audioSimulatedDurationSeconds: 3,
    expectedEntities: {},
  },
  {
    id: 'scen_10_network_interruption',
    name: '10. Network Interruption During Voice Recording',
    language: 'ta-IN',
    category: 'network_interruption',
    groundTruth:
      'Female 30 years, severe respiratory distress, oxygen 84, offline queued for burst delivery, ETA 6 minutes.',
    audioSimulatedDurationSeconds: 5,
    expectedEntities: {
      age: 30,
      gender: 'female',
      etaMinutes: 6,
    },
  },
  {
    id: 'scen_11_immediate_transmission',
    name: '11. Immediate Non-Blocking Transmission',
    language: 'en-IN',
    category: 'non_blocking_send',
    groundTruth:
      '50 male cardiac arrest CPR ongoing defibrillator delivered shock 1 reaching in 4 minutes',
    audioSimulatedDurationSeconds: 5,
    expectedEntities: {
      age: 50,
      gender: 'male',
      etaMinutes: 4,
    },
  },
  {
    id: 'scen_12_hospital_ack_reply',
    name: '12. Hospital Acknowledgment & Two-Way Directives',
    language: 'en-IN',
    category: 'hospital_two_way',
    groundTruth:
      'Ambulance 108 report received and acknowledged. Trauma Bay 2 prepped with blood warmers ready.',
    audioSimulatedDurationSeconds: 5,
    expectedEntities: {},
  },
];

export class DiagnosticCorpusProvider implements ISpeechRecognitionProvider {
  public readonly id = 'diagnostic_mock';
  public readonly name = 'Diagnostic Emergency Corpus';
  public readonly description =
    'Standard ground-truth emergency scenarios for testing Tamil, Tanglish, and Indic speech accuracy.';
  public readonly capabilities: AsrProviderCapabilities = {
    supportsStreaming: false,
    supportsBatchAudio: false,
    requiresBackendCredentials: false,
    isEnabled: true,
    supportedLanguages: ['ta-IN', 'en-IN', 'hi-IN', 'te-IN'],
  };

  private selectedScenarioId = 'scen_1_tamil_pure';
  private isListening = false;
  private abortController: AbortController | null = null;

  public setScenario(id: string) {
    this.selectedScenarioId = id;
  }

  public getScenarios(): EmergencyScenario[] {
    return EMERGENCY_SCENARIOS;
  }

  public getSelectedScenario(): EmergencyScenario {
    return (
      EMERGENCY_SCENARIOS.find((s) => s.id === this.selectedScenarioId) ||
      EMERGENCY_SCENARIOS[0]
    );
  }

  public isSupported(_language: LanguageCode): boolean {
    return true;
  }

  public async startListening(
    _options: SpeechListenOptions,
    callbacks: SpeechRecognitionCallbacks
  ): Promise<void> {
    this.isListening = true;
    this.abortController = new AbortController();

    const scenario = this.getSelectedScenario();
    callbacks.onStart?.();

    // Stream interim word tokens progressively to simulate realistic speech arrival
    const words = scenario.groundTruth.split(' ');
    let accumulated = '';

    for (let i = 0; i < words.length; i++) {
      if (!this.isListening) break;
      await new Promise((r) => setTimeout(r, 180));
      if (!this.isListening) break;

      const word = words[i];
      accumulated = (accumulated + ' ' + word).trim();
      callbacks.onInterimResult?.(word, accumulated);
      callbacks.onVolumeChange?.(Math.min(95, Math.floor(40 + Math.random() * 45)));
    }

    if (this.isListening) {
      callbacks.onFinalResult?.(scenario.groundTruth);
      this.isListening = false;
      callbacks.onEnd?.();
    }
  }

  public async stopListening(): Promise<void> {
    this.isListening = false;
  }

  public cancelListening(): void {
    this.isListening = false;
    this.abortController?.abort();
  }

  /**
   * Evaluates Character & Word Error Rates against ground truth.
   */
  public evaluateAccuracy(produced: string, groundTruth: string): { cer: number; wer: number } {
    const cleanP = produced.trim().toLowerCase();
    const cleanG = groundTruth.trim().toLowerCase();

    // Simple Levenshtein distance for characters
    const cer = Math.max(0, 1 - this.levenshtein(cleanP, cleanG) / Math.max(1, cleanG.length));

    // Word error estimation
    const wordsP = cleanP.split(/\s+/);
    const wordsG = cleanG.split(/\s+/);
    let matchedWords = 0;
    for (const w of wordsP) {
      if (wordsG.includes(w)) matchedWords++;
    }
    const wer = Math.min(1, matchedWords / Math.max(1, wordsG.length));

    return {
      cer: Math.round(cer * 100),
      wer: Math.round(wer * 100),
    };
  }

  private levenshtein(a: string, b: string): number {
    const matrix: number[][] = [];
    for (let i = 0; i <= b.length; i++) matrix[i] = [i];
    for (let j = 0; j <= a.length; j++) matrix[0][j] = j;

    for (let i = 1; i <= b.length; i++) {
      for (let j = 1; j <= a.length; j++) {
        if (b.charAt(i - 1) === a.charAt(j - 1)) {
          matrix[i][j] = matrix[i - 1][j - 1];
        } else {
          matrix[i][j] = Math.min(
            matrix[i - 1][j - 1] + 1,
            matrix[i][j - 1] + 1,
            matrix[i - 1][j] + 1
          );
        }
      }
    }
    return matrix[b.length][a.length];
  }
}
