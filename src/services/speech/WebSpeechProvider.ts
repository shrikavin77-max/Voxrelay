/**
 * Enhanced Web Speech API Provider for Sanjeevani-108.
 * Supports ta-IN, en-IN, hi-IN, te-IN and code-switched speech where supported by Chrome/Edge.
 * Fixes:
 * - Captures full browser recognition lifecycle (onstart, onaudiostart, onsoundstart, onspeechstart, onnomatch, onerror, onend)
 * - Explicitly distinguishes A..E failure modes (mic, init, network/service, unsupported language, no speech recognized)
 * - Auto-restarts cleanly across speech pauses so recognition doesn't terminate prematurely
 * - Deduplicates overlapping words across restarts and commits trailing interim words on manual stop
 * - Never silently translates Tamil/Tanglish/Indic speech
 */

import type { LanguageCode } from '../../types/handover';
import type {
  AsrProviderCapabilities,
  ISpeechRecognitionProvider,
  SpeechDiagnostics,
  SpeechError,
  SpeechFailureCategory,
  SpeechListenOptions,
  SpeechRecognitionCallbacks,
} from './types';

interface IWindowWithSpeech extends Window {
  SpeechRecognition?: any;
  webkitSpeechRecognition?: any;
}

export function getFailureCategoryLabel(cat: SpeechFailureCategory): string | null {
  switch (cat) {
    case 'mic_failure':
      return 'A. Microphone failure';
    case 'recognition_init_failure':
      return 'B. Recognition initialization failure';
    case 'network_or_service_failure':
      return 'C. Network / speech service failure';
    case 'unsupported_language':
      return 'D. Unsupported language';
    case 'no_speech_recognized':
      return 'E. Recognition completed without understanding speech';
    default:
      return null;
  }
}

export class WebSpeechProvider implements ISpeechRecognitionProvider {
  public readonly id = 'webspeech';
  public readonly name = 'Browser Web Speech API';
  public readonly description =
    'Native Chrome/Edge speech recognition using locale models (ta-IN, en-IN, hi-IN, te-IN). Requires online browser speech service.';
  public readonly capabilities: AsrProviderCapabilities = {
    supportsStreaming: true,
    supportsBatchAudio: false,
    requiresBackendCredentials: false,
    isEnabled: true,
    supportedLanguages: ['ta-IN', 'ta-EN', 'en-IN', 'hi-IN', 'te-IN'],
  };

  private recognition: any = null;
  private isListening = false;
  private shouldKeepListening = false;
  private committedTranscript = '';
  private sessionFinalTranscript = '';
  private lastInterimTranscript = '';
  private currentLanguage: LanguageCode = 'ta-IN';
  private callbacks: SpeechRecognitionCallbacks = {};
  private enableTanglish = true;
  private restartTimeout: number | null = null;
  private stopResolver: (() => void) | null = null;
  private fatalErrorOccurred = false;
  private hadSpeechResultInSession = false;
  private consecutiveEmptyRestarts = 0;

  private diagnostics: SpeechDiagnostics = {
    provider: 'webspeech',
    providerName: 'Browser Web Speech API',
    language: 'ta-IN',
    connectionStatus: 'idle',
    recognitionStarted: false,
    audioStarted: false,
    soundDetected: false,
    speechDetected: false,
    partialTranscript: '',
    finalTranscript: '',
    exactErrorCode: null,
    failureCategory: 'none',
    failureCategoryLabel: null,
    tanglishNote: null,
    recentEvents: [],
    updatedAt: Date.now(),
  };

  public isSupported(_language: LanguageCode): boolean {
    if (typeof window === 'undefined') return false;
    const win = window as unknown as IWindowWithSpeech;
    return !!(win.SpeechRecognition || win.webkitSpeechRecognition);
  }

  public getDiagnostics(): SpeechDiagnostics {
    return { ...this.diagnostics, recentEvents: [...this.diagnostics.recentEvents] };
  }

  private emitDiagnostics(patch: Partial<SpeechDiagnostics>, logEvent?: string): void {
    const nextEvents = logEvent
      ? [...this.diagnostics.recentEvents, logEvent].slice(-18)
      : this.diagnostics.recentEvents;

    const failureCategory = patch.failureCategory ?? this.diagnostics.failureCategory;
    this.diagnostics = {
      ...this.diagnostics,
      ...patch,
      failureCategory,
      failureCategoryLabel: getFailureCategoryLabel(failureCategory),
      recentEvents: nextEvents,
      updatedAt: Date.now(),
    };
    this.callbacks.onDiagnosticsUpdate?.(this.getDiagnostics());
  }

  private getFullTranscript(includeInterim = true): string {
    const parts = [this.committedTranscript];
    const cleanFinal = this.stripOverlap(this.committedTranscript, this.sessionFinalTranscript);
    if (cleanFinal) parts.push(cleanFinal);
    if (includeInterim && this.lastInterimTranscript) {
      const base = parts.filter(Boolean).join(' ').trim();
      const cleanInterim = this.stripOverlap(base, this.lastInterimTranscript);
      if (cleanInterim) parts.push(cleanInterim);
    }
    return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  private normalizeWord(w: string): string {
    return w.toLowerCase().replace(/^[\s.,!?;:()"'«»-]+|[\s.,!?;:()"'«»-]+$/g, '');
  }

  /**
   * Removes trailing prefix overlap so engine restarts or interim->final transitions never duplicate words,
   * ignoring minor trailing punctuation differences (e.g. "pulse 110" vs "pulse 110.").
   */
  private stripOverlap(existing: string, incoming: string): string {
    const a = existing.trim();
    const b = incoming.trim();
    if (!a || !b) return b;

    const aNormWords = a.split(/\s+/).map((w) => this.normalizeWord(w)).filter(Boolean);
    const bOrigWords = b.split(/\s+/);
    const bNormWords = bOrigWords.map((w) => this.normalizeWord(w)).filter(Boolean);

    if (aNormWords.length === 0 || bNormWords.length === 0) return b;

    // Exact normalized phrase containment at the end or anywhere in existing tail
    const aNormStr = aNormWords.join(' ');
    const bNormStr = bNormWords.join(' ');
    if (aNormStr.endsWith(bNormStr) || (bNormWords.length >= 3 && aNormStr.includes(bNormStr))) {
      return '';
    }

    const maxOverlap = Math.min(aNormWords.length, bNormWords.length, 30);
    for (let k = maxOverlap; k >= 1; k--) {
      const tail = aNormWords.slice(-k).join(' ');
      const head = bNormWords.slice(0, k).join(' ');
      if (tail === head) {
        return bOrigWords.slice(k).join(' ').trim();
      }
    }
    return b;
  }

  private appendUniqueSegment(base: string, segment: string): string {
    const cleanSeg = this.stripOverlap(base, segment);
    if (!cleanSeg) return base.trim();
    return [base.trim(), cleanSeg].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  private commitSession(promoteTrailingInterim = false): void {
    if (this.sessionFinalTranscript) {
      this.committedTranscript = this.appendUniqueSegment(
        this.committedTranscript,
        this.sessionFinalTranscript
      );
      this.sessionFinalTranscript = '';
    }
    if (promoteTrailingInterim && this.lastInterimTranscript) {
      this.committedTranscript = this.appendUniqueSegment(
        this.committedTranscript,
        this.lastInterimTranscript
      );
      this.lastInterimTranscript = '';
    }
  }

  private clearRestartTimer(): void {
    if (this.restartTimeout !== null) {
      clearTimeout(this.restartTimeout);
      this.restartTimeout = null;
    }
  }

  private detachAndAbortCurrentRecognition(): void {
    if (!this.recognition) return;
    const prev = this.recognition;
    this.recognition = null;
    try {
      prev.onstart = null;
      prev.onaudiostart = null;
      prev.onsoundstart = null;
      prev.onspeechstart = null;
      prev.onspeechend = null;
      prev.onaudioend = null;
      prev.onnomatch = null;
      prev.onresult = null;
      prev.onerror = null;
      prev.onend = null;
      prev.abort();
    } catch {
      // ignore
    }
  }

  private createAndStartInstance(isRestart = false): void {
    if (typeof window === 'undefined') return;
    const win = window as unknown as IWindowWithSpeech;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) return;

    // Strictly guarantee only ONE active SpeechRecognition session & listener set exists
    this.detachAndAbortCurrentRecognition();
    this.hadSpeechResultInSession = false;
    const rec = new SpeechRec();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    // Tanglish (ta-EN) uses en-IN acoustic/LM recognition so English vitals + romanized Tamil words transcribe cleanly
    rec.lang = this.currentLanguage === 'ta-EN' ? 'en-IN' : this.currentLanguage;
    this.recognition = rec;

    this.emitDiagnostics(
      {
        connectionStatus: isRestart ? 'restarting' : 'initializing',
      },
      isRestart ? `restart(${this.currentLanguage})` : `start(${this.currentLanguage})`
    );

    rec.onstart = () => {
      this.isListening = true;
      this.emitDiagnostics(
        {
          connectionStatus: 'listening',
          recognitionStarted: true,
        },
        'onstart'
      );
      if (!isRestart) {
        this.callbacks.onStart?.();
      }
    };

    rec.onaudiostart = () => {
      this.emitDiagnostics({ audioStarted: true }, 'onaudiostart');
    };

    rec.onsoundstart = () => {
      this.emitDiagnostics({ soundDetected: true }, 'onsoundstart');
    };

    rec.onspeechstart = () => {
      this.emitDiagnostics({ speechDetected: true }, 'onspeechstart');
    };

    rec.onspeechend = () => {
      this.emitDiagnostics({}, 'onspeechend');
    };

    rec.onaudioend = () => {
      this.emitDiagnostics({}, 'onaudioend');
    };

    rec.onnomatch = () => {
      this.emitDiagnostics(
        {
          exactErrorCode: 'nomatch',
          failureCategory: this.getFullTranscript(true) ? 'none' : 'no_speech_recognized',
        },
        'onnomatch'
      );
    };

    rec.onresult = (event: any) => {
      let sessionFinal = '';
      let interimChunk = '';

      for (let i = 0; i < event.results.length; ++i) {
        const item = event.results[i];
        const rawTranscript = item[0]?.transcript?.trim() || '';
        if (!rawTranscript) continue;

        const cleanTranscript = this.enableTanglish
          ? this.postProcessWhitespace(rawTranscript)
          : rawTranscript;

        if (item.isFinal) {
          sessionFinal = this.appendUniqueSegment(sessionFinal, cleanTranscript);
        } else {
          interimChunk = this.appendUniqueSegment(interimChunk, cleanTranscript);
        }
      }

      if (sessionFinal || interimChunk) {
        this.hadSpeechResultInSession = true;
        this.consecutiveEmptyRestarts = 0;
      }

      this.sessionFinalTranscript = sessionFinal;
      this.lastInterimTranscript = interimChunk;

      const combinedFull = this.getFullTranscript(true);
      const finalOnly = this.getFullTranscript(false);

      this.emitDiagnostics(
        {
          partialTranscript: interimChunk.trim(),
          finalTranscript: finalOnly,
          exactErrorCode: null,
          failureCategory: 'none',
        },
        `onresult(${finalOnly ? 'final' : 'interim'}:${combinedFull.length}ch)`
      );

      this.callbacks.onInterimResult?.(interimChunk.trim(), combinedFull);

      if (finalOnly) {
        this.callbacks.onFinalResult?.(finalOnly);
      }
    };

    rec.onerror = (event: any) => {
      const errType = event?.error || 'unknown';
      console.warn('[WebSpeechProvider] rec.onerror:', errType, event?.message || '');

      if (errType === 'no-speech') {
        this.emitDiagnostics(
          {
            exactErrorCode: 'no-speech',
            failureCategory: this.getFullTranscript(true) ? 'none' : 'no_speech_recognized',
          },
          'onerror:no-speech'
        );
        // Pause with no words yet — let onend auto-restart while user is still speaking
        return;
      }

      if (errType === 'aborted') {
        this.emitDiagnostics({ exactErrorCode: 'aborted' }, 'onerror:aborted');
        return;
      }

      let speechErr: SpeechError;

      if (errType === 'not-allowed' || errType === 'permission-denied') {
        this.fatalErrorOccurred = true;
        this.shouldKeepListening = false;
        speechErr = {
          type: 'not-allowed',
          failureCategory: 'mic_failure',
          errorCode: errType,
          message: 'Microphone permission was blocked by the browser.',
          suggestion: 'Allow microphone permissions in Chrome/Edge site settings, or type manually.',
          originalError: event,
        };
      } else if (errType === 'audio-capture') {
        this.fatalErrorOccurred = true;
        this.shouldKeepListening = false;
        speechErr = {
          type: 'not-allowed',
          failureCategory: 'mic_failure',
          errorCode: 'audio-capture',
          message: 'Speech engine could not capture microphone audio (audio-capture).',
          suggestion: 'Check that your default microphone is plugged in and not exclusively locked by another app.',
          originalError: event,
        };
      } else if (errType === 'service-not-allowed') {
        this.fatalErrorOccurred = true;
        this.shouldKeepListening = false;
        speechErr = {
          type: 'service-unavailable',
          failureCategory: 'network_or_service_failure',
          errorCode: 'service-not-allowed',
          message: `Browser speech-to-text service is disabled or disallowed (${errType}) for ${this.currentLanguage}.`,
          suggestion: 'Enable browser online speech recognition or configure Server ASR. Your WAV audio is still being recorded.',
          originalError: event,
        };
      } else if (errType === 'network') {
        this.fatalErrorOccurred = true;
        this.shouldKeepListening = false;
        speechErr = {
          type: 'network',
          failureCategory: 'network_or_service_failure',
          errorCode: 'network',
          message: `Browser speech service network error for ${this.currentLanguage}. Browser Web Speech requires internet access to cloud ASR servers.`,
          suggestion: 'WAV audio is still recorded locally. Verify internet connectivity or type/replay the recording manually.',
          originalError: event,
        };
      } else if (errType === 'language-not-supported') {
        this.fatalErrorOccurred = true;
        this.shouldKeepListening = false;
        speechErr = {
          type: 'language-not-supported',
          failureCategory: 'unsupported_language',
          errorCode: 'language-not-supported',
          message: `Browser speech engine reported ${this.currentLanguage} is not supported on this device/browser.`,
          suggestion: 'Switch to English (en-IN), test Chrome vs Edge online speech support, or type the report manually. WAV audio is preserved.',
          originalError: event,
        };
      } else {
        speechErr = {
          type: 'unknown',
          failureCategory: 'recognition_init_failure',
          errorCode: errType,
          message: `Speech recognition error (${errType})${event?.message ? `: ${event.message}` : ''}`,
          suggestion: 'Audio recording continues safely. You can replay the WAV audio and edit the transcript manually.',
          originalError: event,
        };
      }

      this.emitDiagnostics(
        {
          connectionStatus: 'error',
          exactErrorCode: speechErr.errorCode || errType,
          failureCategory: speechErr.failureCategory || 'unknown' as any,
        },
        `onerror:${errType}`
      );
      this.callbacks.onError?.(speechErr);
    };

    rec.onend = () => {
      if (this.recognition !== rec) return;
      this.isListening = false;
      const hadSessionText = !!(this.sessionFinalTranscript || this.lastInterimTranscript);

      if (hadSessionText) {
        this.commitSession(!this.shouldKeepListening || !this.hadSpeechResultInSession || true);
        if (this.shouldKeepListening) {
          this.lastInterimTranscript = '';
        }
        const finalText = this.committedTranscript.trim();
        if (finalText) {
          this.callbacks.onFinalResult?.(finalText);
        }
      } else {
        this.consecutiveEmptyRestarts++;
      }

      const finalText = this.committedTranscript.trim();

      if (!this.shouldKeepListening) {
        const finalFailureCat: SpeechFailureCategory =
          this.diagnostics.failureCategory !== 'none'
            ? this.diagnostics.failureCategory
            : finalText
            ? 'none'
            : this.diagnostics.audioStarted
            ? 'no_speech_recognized'
            : 'recognition_init_failure';

        this.emitDiagnostics(
          {
            connectionStatus: 'completed',
            partialTranscript: '',
            finalTranscript: finalText,
            failureCategory: finalFailureCat,
          },
          'onend(final)'
        );

        if (this.stopResolver) {
          const resolve = this.stopResolver;
          this.stopResolver = null;
          resolve();
        } else {
          this.callbacks.onEnd?.();
        }
        return;
      }

      // Stop spinning empty Web Speech restarts indefinitely if mic is open in prolonged silence
      if (this.consecutiveEmptyRestarts >= 5) {
        this.shouldKeepListening = false;
        this.emitDiagnostics(
          {
            connectionStatus: 'completed',
            partialTranscript: '',
            finalTranscript: finalText,
            failureCategory: finalText ? 'none' : 'no_speech_recognized',
          },
          'onend(silence-pause-limit)'
        );
        return;
      }

      this.emitDiagnostics({ connectionStatus: 'restarting' }, 'onend(pause-restart)');

      if (!this.fatalErrorOccurred) {
        this.clearRestartTimer();
        const delayMs = this.consecutiveEmptyRestarts > 0 ? 500 : 180;
        this.restartTimeout = window.setTimeout(() => {
          if (this.shouldKeepListening && !this.fatalErrorOccurred) {
            try {
              this.createAndStartInstance(true);
            } catch {
              this.shouldKeepListening = false;
              this.emitDiagnostics(
                {
                  connectionStatus: 'error',
                  failureCategory: 'recognition_init_failure',
                  exactErrorCode: 'restart-failed',
                },
                'restart-throw'
              );
              this.callbacks.onEnd?.();
            }
          }
        }, delayMs);
      }
    };

    try {
      rec.start();
    } catch (err: any) {
      this.isListening = false;
      this.shouldKeepListening = false;
      this.emitDiagnostics(
        {
          connectionStatus: 'error',
          recognitionStarted: false,
          exactErrorCode: err?.name || 'start-failed',
          failureCategory: 'recognition_init_failure',
        },
        `startThrow:${err?.message || 'error'}`
      );
      this.callbacks.onError?.({
        type: 'service-unavailable',
        failureCategory: 'recognition_init_failure',
        errorCode: err?.name || 'start-failed',
        message: err?.message || 'Could not start browser speech recognition.',
        suggestion: 'Your WAV audio is still captured locally. You can replay it and type/edit manually.',
        originalError: err,
      });
    }
  }

  public async startListening(
    options: SpeechListenOptions,
    callbacks: SpeechRecognitionCallbacks
  ): Promise<void> {
    if (typeof window === 'undefined') return;

    const win = window as unknown as IWindowWithSpeech;
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    this.currentLanguage = options.language;
    this.enableTanglish = options.enableTanglishPostProcessing !== false;
    this.callbacks = callbacks;

    const tanglishNote =
      options.language === 'ta-EN'
        ? 'Tanglish mode active: using en-IN recognition for mixed Tamil-English speech; review & edit transcript before sending.'
        : options.language === 'ta-IN'
        ? 'Note: Browser ta-IN recognition primarily outputs Tamil script; switch to Tanglish (ta-EN) for mixed Tamil-English.'
        : null;

    this.diagnostics = {
      provider: 'webspeech',
      providerName: this.name,
      language: options.language,
      connectionStatus: 'initializing',
      recognitionStarted: false,
      audioStarted: false,
      soundDetected: false,
      speechDetected: false,
      partialTranscript: '',
      finalTranscript: '',
      exactErrorCode: null,
      failureCategory: 'none',
      failureCategoryLabel: null,
      tanglishNote,
      recentEvents: [],
      updatedAt: Date.now(),
    };

    if (!SpeechRec) {
      this.emitDiagnostics(
        {
          connectionStatus: 'error',
          exactErrorCode: 'api-unsupported',
          failureCategory: 'recognition_init_failure',
        },
        'api-unsupported'
      );
      callbacks.onError?.({
        type: 'service-unavailable',
        failureCategory: 'recognition_init_failure',
        errorCode: 'api-unsupported',
        message: 'Browser Web Speech API (SpeechRecognition / webkitSpeechRecognition) is not supported in this browser.',
        suggestion: 'Please use Google Chrome or Microsoft Edge for live speech-to-text. Your WAV microphone recording is still captured.',
      });
      return;
    }

    this.clearRestartTimer();
    this.detachAndAbortCurrentRecognition();
    this.committedTranscript = '';
    this.sessionFinalTranscript = '';
    this.lastInterimTranscript = '';
    this.fatalErrorOccurred = false;
    this.consecutiveEmptyRestarts = 0;
    this.shouldKeepListening = true;

    this.emitDiagnostics({}, 'init');
    this.createAndStartInstance(false);
  }

  public async stopListening(): Promise<void> {
    this.shouldKeepListening = false;
    this.clearRestartTimer();
    this.emitDiagnostics({ connectionStatus: 'stopping' }, 'manual-stop');

    if (!this.recognition || !this.isListening) {
      this.commitSession(true);
      const finalText = this.committedTranscript.trim();
      if (finalText) {
        this.callbacks.onFinalResult?.(finalText);
      }
      const finalCat: SpeechFailureCategory =
        this.diagnostics.failureCategory !== 'none'
          ? this.diagnostics.failureCategory
          : finalText
          ? 'none'
          : this.diagnostics.audioStarted
          ? 'no_speech_recognized'
          : 'recognition_init_failure';

      this.emitDiagnostics(
        {
          connectionStatus: 'completed',
          partialTranscript: '',
          finalTranscript: finalText,
          failureCategory: finalCat,
        },
        'stop(already-ended)'
      );
      return;
    }

    await new Promise<void>((resolve) => {
      const timeout = window.setTimeout(() => {
        if (this.stopResolver) {
          this.stopResolver = null;
          this.commitSession(true);
          const finalText = this.committedTranscript.trim();
          if (finalText) {
            this.callbacks.onFinalResult?.(finalText);
          }
          const finalCat: SpeechFailureCategory =
            this.diagnostics.failureCategory !== 'none'
              ? this.diagnostics.failureCategory
              : finalText
              ? 'none'
              : this.diagnostics.audioStarted
              ? 'no_speech_recognized'
              : 'recognition_init_failure';

          this.emitDiagnostics(
            {
              connectionStatus: 'completed',
              partialTranscript: '',
              finalTranscript: finalText,
              failureCategory: finalCat,
            },
            'stop(grace-timeout)'
          );
          resolve();
        }
      }, 600);

      this.stopResolver = () => {
        clearTimeout(timeout);
        resolve();
      };

      try {
        this.recognition.stop();
      } catch {
        clearTimeout(timeout);
        this.stopResolver = null;
        resolve();
      }
    });
  }

  public cancelListening(): void {
    this.shouldKeepListening = false;
    this.isListening = false;
    this.clearRestartTimer();
    this.stopResolver = null;
    if (this.recognition) {
      try {
        this.recognition.abort();
      } catch {
        // ignore
      }
    }
    this.emitDiagnostics({ connectionStatus: 'idle' }, 'cancel');
  }

  /**
   * Normalizes whitespace while strictly preserving original recognized speech.
   * Never silently translates or replaces Tamil, Tanglish, Hindi, or Telugu words.
   */
  private postProcessWhitespace(text: string): string {
    return text.replace(/\s+/g, ' ').trim();
  }
}
