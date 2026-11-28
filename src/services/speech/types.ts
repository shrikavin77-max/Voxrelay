import type { LanguageCode } from '../../types/handover';

export type SpeechProviderType = 'webspeech' | 'whisper_bhashini' | 'wispr_api' | 'diagnostic_mock';

/**
 * High-level diagnostic root-cause categories distinguishing A..E failures:
 * A. mic_failure
 * B. recognition_init_failure
 * C. network_or_service_failure
 * D. unsupported_language
 * E. no_speech_recognized
 */
export type SpeechFailureCategory =
  | 'none'
  | 'mic_failure'
  | 'recognition_init_failure'
  | 'network_or_service_failure'
  | 'unsupported_language'
  | 'no_speech_recognized';

export type SpeechConnectionLifecycleStatus =
  | 'idle'
  | 'initializing'
  | 'listening'
  | 'restarting'
  | 'stopping'
  | 'completed'
  | 'error'
  | 'disabled';

export interface SpeechError {
  type:
    | 'not-allowed'
    | 'no-speech'
    | 'network'
    | 'language-not-supported'
    | 'service-unavailable'
    | 'unknown';
  failureCategory?: SpeechFailureCategory;
  errorCode?: string;
  message: string;
  suggestion: string;
  originalError?: any;
}

export interface SpeechDiagnostics {
  provider: SpeechProviderType;
  providerName: string;
  language: LanguageCode;
  connectionStatus: SpeechConnectionLifecycleStatus;
  recognitionStarted: boolean;
  audioStarted: boolean;
  soundDetected: boolean;
  speechDetected: boolean;
  partialTranscript: string;
  finalTranscript: string;
  exactErrorCode: string | null;
  failureCategory: SpeechFailureCategory;
  failureCategoryLabel: string | null;
  tanglishNote: string | null;
  recentEvents: string[];
  updatedAt: number;
}

export interface AsrProviderCapabilities {
  supportsStreaming: boolean;
  supportsBatchAudio: boolean;
  requiresBackendCredentials: boolean;
  isEnabled: boolean;
  statusReason?: string;
  supportedLanguages: LanguageCode[];
}

export interface AsrStreamChunk {
  audioChunk: Blob | ArrayBuffer | Int16Array;
  mimeType: string;
  sampleRateHz?: number;
  sequenceNumber: number;
}

export interface SpeechRecognitionCallbacks {
  onStart?: () => void;
  onInterimResult?: (interimChunk: string, fullCombinedTranscript: string) => void;
  onFinalResult?: (finalTranscript: string) => void;
  onError?: (error: SpeechError) => void;
  onEnd?: () => void;
  onAudioCaptured?: (blob: Blob, audioUrl: string, durationSeconds: number) => void;
  onVolumeChange?: (volume: number) => void;
  onDiagnosticsUpdate?: (diagnostics: SpeechDiagnostics) => void;
}

export interface SpeechListenOptions {
  language: LanguageCode;
  enableTanglishPostProcessing?: boolean;
}

/**
 * Clean, provider-independent ASR adapter interface.
 * Implementations can operate via browser streaming (Web Speech), batch WAV upload (Server ASR),
 * or future streaming sessions (e.g. Wispr Voice Interface API once configured on backend).
 */
export interface ISpeechRecognitionProvider {
  readonly id: SpeechProviderType;
  readonly name: string;
  readonly description: string;
  readonly capabilities: AsrProviderCapabilities;
  isSupported(language: LanguageCode): boolean;
  startListening(options: SpeechListenOptions, callbacks: SpeechRecognitionCallbacks): Promise<void>;
  stopListening(): Promise<void>;
  cancelListening(): void;
  pushStreamChunk?(chunk: AsrStreamChunk): Promise<void>;
  getDiagnostics?(): SpeechDiagnostics;
}

export interface SpeechBenchmarkResult {
  scenarioId: string;
  scenarioName: string;
  language: LanguageCode;
  groundTruth: string;
  producedTranscript: string;
  characterAccuracyPercent: number;
  wordAccuracyPercent: number;
  latencyMs: number;
  provider: SpeechProviderType;
  passed: boolean;
  notes: string;
}
