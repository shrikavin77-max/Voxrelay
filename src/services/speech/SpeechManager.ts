/**
 * Central Speech Recognition Manager for Sanjeevani-108 / VOXRELAY.
 * Coordinates WAV audio capture independently of speech recognition
 * so microphone audio is NEVER lost when speech recognition fails, is offline,
 * or uses a disabled placeholder provider (Wispr Voice Interface API).
 */

import type { LanguageCode } from '../../types/handover';
import type {
  ISpeechRecognitionProvider,
  SpeechDiagnostics,
  SpeechError,
  SpeechListenOptions,
  SpeechProviderType,
  SpeechRecognitionCallbacks,
} from './types';
import { WebSpeechProvider, getFailureCategoryLabel } from './WebSpeechProvider';
import { WhisperBhashiniProvider } from './WhisperBhashiniProvider';
import { WisprApiProvider } from './WisprApiProvider';
import { DiagnosticCorpusProvider } from './DiagnosticCorpusProvider';
import { audioRecorder } from './AudioRecorderService';

export class SpeechManager {
  private webSpeechProvider = new WebSpeechProvider();
  private whisperBhashiniProvider = new WhisperBhashiniProvider();
  private wisprApiProvider = new WisprApiProvider();
  private diagnosticCorpusProvider = new DiagnosticCorpusProvider();

  private activeProviderType: SpeechProviderType = 'webspeech';
  private isListening = false;
  private isAudioRecording = false;
  private isStarting = false;
  private speechEncounteredError = false;
  private currentLanguage: LanguageCode = 'ta-IN';
  private latestAudioUrl: string | null = null;
  private latestAudioBlob: Blob | null = null;
  private latestAudioDuration = 0;
  private activeCallbacks: SpeechRecognitionCallbacks | null = null;
  private latestDiagnostics: SpeechDiagnostics = {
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

  constructor() {
    // Browser Web Speech API is the primary free recognition provider.
    // MediaRecorder still captures independent WAV audio even when Web Speech is unavailable.
  }

  public getActiveProvider(): ISpeechRecognitionProvider {
    switch (this.activeProviderType) {
      case 'whisper_bhashini':
        return this.whisperBhashiniProvider;
      case 'wispr_api':
        return this.wisprApiProvider;
      case 'diagnostic_mock':
        return this.diagnosticCorpusProvider;
      case 'webspeech':
      default:
        return this.webSpeechProvider;
    }
  }

  public getActiveProviderType(): SpeechProviderType {
    return this.activeProviderType;
  }

  public setActiveProviderType(type: SpeechProviderType) {
    if (this.isListening || this.isAudioRecording) {
      this.cancelListening();
    }
    this.activeProviderType = type;
    const provider = this.getActiveProvider();
    this.latestDiagnostics = {
      ...this.latestDiagnostics,
      provider: type,
      providerName: provider.name,
      connectionStatus: type === 'wispr_api' && !this.wisprApiProvider.isSupported(this.currentLanguage) ? 'disabled' : 'idle',
      failureCategory: 'none',
      failureCategoryLabel: null,
      exactErrorCode: null,
      updatedAt: Date.now(),
    };
  }

  public getWhisperBhashiniProvider(): WhisperBhashiniProvider {
    return this.whisperBhashiniProvider;
  }

  public getWisprApiProvider(): WisprApiProvider {
    return this.wisprApiProvider;
  }

  public getDiagnosticCorpusProvider(): DiagnosticCorpusProvider {
    return this.diagnosticCorpusProvider;
  }

  public getDiagnostics(): SpeechDiagnostics {
    return { ...this.latestDiagnostics, recentEvents: [...this.latestDiagnostics.recentEvents] };
  }

  public getLatestAudio(): { blob: Blob | null; url: string | null; duration: number } {
    return {
      blob: this.latestAudioBlob,
      url: this.latestAudioUrl,
      duration: this.latestAudioDuration,
    };
  }

  public getIsListening(): boolean {
    return this.isListening || this.isAudioRecording || this.isStarting;
  }

  public getCurrentLanguage(): LanguageCode {
    return this.currentLanguage;
  }

  public setLanguage(lang: LanguageCode) {
    this.currentLanguage = lang;
    this.latestDiagnostics = {
      ...this.latestDiagnostics,
      language: lang,
      tanglishNote:
        lang === 'ta-EN'
          ? 'Tanglish mode active: using en-IN recognition for mixed Tamil-English speech.'
          : lang === 'ta-IN'
          ? 'Browser ta-IN outputs Tamil script primarily; use Tanglish (ta-EN) for mixed Tamil-English.'
          : null,
      updatedAt: Date.now(),
    };
  }

  public isProviderSupported(type: SpeechProviderType, lang: LanguageCode): boolean {
    if (type === 'webspeech') return this.webSpeechProvider.isSupported(lang);
    if (type === 'whisper_bhashini') return this.whisperBhashiniProvider.isSupported(lang);
    if (type === 'wispr_api') return this.wisprApiProvider.isSupported(lang);
    if (type === 'diagnostic_mock') return this.diagnosticCorpusProvider.isSupported(lang);
    return false;
  }

  private publishDiagnostics(diag: SpeechDiagnostics, callbacks?: SpeechRecognitionCallbacks) {
    this.latestDiagnostics = diag;
    (callbacks || this.activeCallbacks)?.onDiagnosticsUpdate?.(diag);
  }

  public async startListening(
    options: SpeechListenOptions,
    callbacks: SpeechRecognitionCallbacks
  ): Promise<boolean> {
    if (this.isListening || this.isAudioRecording || this.isStarting) {
      return false;
    }

    this.isStarting = true;
    this.currentLanguage = options.language;
    this.speechEncounteredError = false;
    this.latestAudioBlob = null;
    this.latestAudioUrl = null;
    this.latestAudioDuration = 0;
    this.activeCallbacks = callbacks;

    const provider = this.getActiveProvider();
    this.publishDiagnostics(
      {
        provider: this.activeProviderType,
        providerName: provider.name,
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
        tanglishNote:
          options.language === 'ta-EN'
            ? 'Tanglish mode active: using en-IN recognition for mixed Tamil-English speech.'
            : options.language === 'ta-IN'
            ? 'Browser ta-IN outputs Tamil script primarily; use Tanglish (ta-EN) for mixed Tamil-English.'
            : null,
        recentEvents: [`manager:start(${this.activeProviderType},${options.language})`],
        updatedAt: Date.now(),
      },
      callbacks
    );

    // Diagnostic mock doesn't need real mic hardware
    if (this.activeProviderType === 'diagnostic_mock') {
      this.isListening = true;
      this.isAudioRecording = false;
      this.isStarting = false;
      await provider.startListening(options, {
        ...callbacks,
        onEnd: () => {
          this.isListening = false;
          this.publishDiagnostics(
            {
              ...this.latestDiagnostics,
              connectionStatus: 'completed',
              recognitionStarted: true,
              recentEvents: [...this.latestDiagnostics.recentEvents, 'diagnostic_mock:completed'],
              updatedAt: Date.now(),
            },
            callbacks
          );
          callbacks.onEnd?.();
        },
      });
      return true;
    }

    // 1. Start WAV audio recorder; abort only if mic hardware / permission fails
    let recorderStarted = false;
    try {
      recorderStarted = await audioRecorder.startRecording({
        onVolumeChange: callbacks.onVolumeChange,
        onError: (err) => {
          const failureCategory = err.failureCategory || 'mic_failure';
          if (err.type === 'not-allowed' || err.type === 'service-unavailable') {
            this.isAudioRecording = false;
            this.isListening = false;
            this.isStarting = false;
          }
          this.publishDiagnostics(
            {
              ...this.latestDiagnostics,
              connectionStatus: 'error',
              exactErrorCode: err.errorCode || err.type,
              failureCategory,
              failureCategoryLabel: getFailureCategoryLabel(failureCategory),
              recentEvents: [...this.latestDiagnostics.recentEvents, `mic:error(${err.type})`],
              updatedAt: Date.now(),
            },
            callbacks
          );
          callbacks.onError?.({ ...err, failureCategory });
        },
      });
    } catch (e: any) {
      console.warn('[SpeechManager] Failed to start audio recorder:', e);
      recorderStarted = false;
    }

    if (!recorderStarted) {
      this.isListening = false;
      this.isAudioRecording = false;
      this.isStarting = false;
      this.publishDiagnostics(
        {
          ...this.latestDiagnostics,
          connectionStatus: 'error',
          exactErrorCode: this.latestDiagnostics.exactErrorCode || 'mic-init-failed',
          failureCategory: 'mic_failure',
          failureCategoryLabel: getFailureCategoryLabel('mic_failure'),
          recentEvents: [...this.latestDiagnostics.recentEvents, 'mic:start-failed'],
          updatedAt: Date.now(),
        },
        callbacks
      );
      return false;
    }

    this.isAudioRecording = true;
    this.isListening = true;
    this.isStarting = false;

    const wrappedCallbacks: SpeechRecognitionCallbacks = {
      onStart: () => {
        callbacks.onStart?.();
      },
      onInterimResult: (chunk, full) => {
        callbacks.onInterimResult?.(chunk, full);
      },
      onFinalResult: (finalText) => {
        callbacks.onFinalResult?.(finalText);
      },
      onDiagnosticsUpdate: (diag) => {
        this.publishDiagnostics(diag, callbacks);
      },
      onError: (err: SpeechError) => {
        console.warn(`[SpeechManager] Speech provider encountered ${err.type}:`, err.message);
        this.speechEncounteredError = true;
        if (err.type === 'not-allowed') {
          this.isListening = false;
          this.isAudioRecording = false;
          audioRecorder.cancelRecording();
        }
        callbacks.onError?.(err);
      },
      onEnd: () => {
        if (!this.isAudioRecording) {
          this.isListening = false;
          callbacks.onEnd?.();
        }
      },
      onVolumeChange: callbacks.onVolumeChange,
    };

    try {
      await provider.startListening(options, wrappedCallbacks);
    } catch (err: any) {
      this.speechEncounteredError = true;
      this.publishDiagnostics(
        {
          ...this.latestDiagnostics,
          connectionStatus: 'error',
          exactErrorCode: err?.name || 'provider-start-throw',
          failureCategory: 'recognition_init_failure',
          failureCategoryLabel: getFailureCategoryLabel('recognition_init_failure'),
          recentEvents: [...this.latestDiagnostics.recentEvents, 'provider:start-throw'],
          updatedAt: Date.now(),
        },
        callbacks
      );
      callbacks.onError?.({
        type: 'service-unavailable',
        failureCategory: 'recognition_init_failure',
        errorCode: err?.name || 'provider-start-throw',
        message: err?.message || 'Speech recognition engine unavailable.',
        suggestion: 'WAV audio is safely being recorded. You can replay it and type/edit manually.',
        originalError: err,
      });
    }

    return true;
  }

  public async stopListening(): Promise<{ blob: Blob | null; url: string | null; duration: number; emptyRecording?: boolean }> {
    this.isStarting = false;
    this.isListening = false;
    const wasRecording = this.isAudioRecording;
    this.isAudioRecording = false;

    const provider = this.getActiveProvider();
    let emptyRecording = false;

    const stopProviderPromise = provider.stopListening().catch((e) => {
      console.warn('[SpeechManager] Error stopping provider:', e);
    });

    const stopRecorderPromise = wasRecording
      ? audioRecorder.stopRecording().catch((e) => {
          console.warn('[SpeechManager] Error stopping audio recorder:', e);
          return null;
        })
      : Promise.resolve(null);

    const [, audioResult] = await Promise.all([stopProviderPromise, stopRecorderPromise]);

    if (wasRecording) {
      if (audioResult && audioResult.blob.size > 0) {
        this.latestAudioBlob = audioResult.blob;
        this.latestAudioUrl = audioResult.url;
        this.latestAudioDuration = audioResult.duration;
        this.activeCallbacks?.onAudioCaptured?.(
          audioResult.blob,
          audioResult.url,
          audioResult.duration
        );
      } else {
        emptyRecording = true;
      }
    }

    return {
      blob: this.latestAudioBlob,
      url: this.latestAudioUrl,
      duration: this.latestAudioDuration,
      emptyRecording,
    };
  }

  public cancelListening(): void {
    this.isStarting = false;
    this.isListening = false;
    this.isAudioRecording = false;
    this.speechEncounteredError = false;
    const provider = this.getActiveProvider();
    provider.cancelListening();
    audioRecorder.cancelRecording();
  }

  public getWaveformData(): Uint8Array | null {
    return audioRecorder.getWaveformData();
  }

  public getSpeechEncounteredError(): boolean {
    return this.speechEncounteredError;
  }
}

export const speechManager = new SpeechManager();
