/**
 * Browser SpeechSynthesis wrapper for Sanjeevani-108.
 * Provides read-back of clinical values, confirmation requests, and hospital voice readouts.
 */

class SpeechSynthesisService {
  private synth: SpeechSynthesis | null = null;
  private voices: SpeechSynthesisVoice[] = [];
  private readonly silentMode = true;

  constructor() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      this.synth = window.speechSynthesis;
      this.loadVoices();
      if (speechSynthesis.onvoiceschanged !== undefined) {
        speechSynthesis.onvoiceschanged = () => this.loadVoices();
      }
    }
  }

  private loadVoices() {
    if (this.synth) {
      this.voices = this.synth.getVoices();
    }
  }

  public getAvailableVoices(): SpeechSynthesisVoice[] {
    return this.voices;
  }

  /**
   * Speak a message with custom language, rate, and completion callback
   */
  public speak(
    _text: string,
    options: {
      lang?: string;
      rate?: number;
      pitch?: number;
      onEnd?: () => void;
      onError?: (err: unknown) => void;
    } = {}
  ): void {
    // Strict silent mode: never automatically speak patient reports or directives via TTS
    if (this.silentMode || !this.synth) {
      this.cancel();
      options.onEnd?.();
      return;
    }
  }

  public cancel(): void {
    if (this.synth && this.synth.speaking) {
      this.synth.cancel();
    }
  }

  public isSpeaking(): boolean {
    return !!(this.synth && this.synth.speaking);
  }

  /**
   * Generates formatted clinical read-back prose strictly based on confirmed/unconfirmed facts
   */
  public generateReadBackText(data: {
    age: number | null;
    gender: string | null;
    injury_condition: string | null;
    bp: string | null;
    pulse: number | null;
    spo2: number | null;
    interventions: string | null;
    eta_minutes: number | null;
  }): string {
    const parts: string[] = ['Read back.'];

    // Demographics
    if (data.age && data.gender) {
      parts.push(`${data.age} year old ${data.gender}.`);
    } else if (data.age) {
      parts.push(`${data.age} years old.`);
    } else if (data.gender) {
      parts.push(`Patient is ${data.gender}.`);
    } else {
      parts.push('Age and gender not reported.');
    }

    // Condition
    if (data.injury_condition) {
      parts.push(`Condition: ${data.injury_condition}.`);
    } else {
      parts.push('Condition not reported.');
    }

    // Vitals
    const vitalsSpoken: string[] = [];
    if (data.bp) vitalsSpoken.push(`Blood pressure ${data.bp.replace('/', ' over ')}`);
    if (data.pulse) vitalsSpoken.push(`Pulse ${data.pulse}`);
    if (data.spo2) vitalsSpoken.push(`SpO2 ${data.spo2} percent`);

    if (vitalsSpoken.length > 0) {
      parts.push(vitalsSpoken.join(', ') + '.');
    } else {
      parts.push('No vital signs reported.');
    }

    // Missing vital warnings
    const missingVitals: string[] = [];
    if (!data.bp) missingVitals.push('blood pressure');
    if (!data.pulse) missingVitals.push('pulse');
    if (!data.spo2) missingVitals.push('oxygen saturation');
    if (missingVitals.length > 0 && missingVitals.length < 3) {
      parts.push(`Note: ${missingVitals.join(' and ')} not reported.`);
    }

    // Interventions
    if (data.interventions) {
      parts.push(`Intervention: ${data.interventions}.`);
    }

    // ETA
    if (data.eta_minutes !== null) {
      parts.push(`Estimated arrival in ${data.eta_minutes} minutes.`);
    } else {
      parts.push('ETA not reported.');
    }

    parts.push('Confirm?');
    return parts.join(' ');
  }

  /**
   * Generates ER critical alert voice readout for hospital dashboard
   */
  public generateHospitalAlertText(data: {
    bp: string | null;
    injury_condition: string | null;
    eta_minutes: number | null;
    pulse: number | null;
  }): string {
    const parts = ['Incoming ambulance update.'];
    if (data.injury_condition) {
      parts.push(`Patient with ${data.injury_condition}.`);
    }
    if (data.bp) {
      parts.push(`Blood pressure reported as ${data.bp.replace('/', ' over ')}.`);
    }
    if (data.pulse) {
      parts.push(`Pulse ${data.pulse}.`);
    }
    if (data.eta_minutes !== null) {
      parts.push(`Estimated arrival ${data.eta_minutes} minutes.`);
    }
    return parts.join(' ');
  }
}

export const speechService = new SpeechSynthesisService();
