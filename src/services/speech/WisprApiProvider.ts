/**
 * Official Wispr Voice Interface API Adapter (Disabled Placeholder).
 *
 * IMPORTANT:
 * - No official Wispr developer access or API endpoints are currently available.
 * - Zero hardcoded/invented/unofficial Wispr endpoints exist in this file.
 * - Zero credentials are stored on the frontend; all future Wispr keys/endpoints belong
 *   exclusively on the backend (`WISPR_API_ENABLED`, `WISPR_API_KEY`, `WISPR_API_BASE_URL`).
 * - Implements the provider-independent `ISpeechRecognitionProvider` interface including
 *   `pushStreamChunk` so live streaming transcription can be wired cleanly once official docs arrive.
 */

import type { LanguageCode } from '../../types/handover';
import type {
  AsrProviderCapabilities,
  AsrStreamChunk,
  ISpeechRecognitionProvider,
  SpeechDiagnostics,
  SpeechListenOptions,
  SpeechRecognitionCallbacks,
} from './types';

export class WisprApiProvider implements ISpeechRecognitionProvider {
  public readonly id = 'wispr_api';
  public readonly name = 'Wispr Voice Interface API (Disabled Placeholder)';
  public readonly description =
    'Prepared adapter interface for future official Wispr Voice Interface API streaming/batch ASR. Disabled until backend credentials & official endpoint specs are configured.';

  private backendConfigured = false;
  private diagnostics: SpeechDiagnostics = {
    provider: 'wispr_api',
    providerName: 'Wispr Voice Interface API',
    language: 'en-IN',
    connectionStatus: 'disabled',
    recognitionStarted: false,
    audioStarted: false,
    soundDetected: false,
    speechDetected: false,
    partialTranscript: '',
    finalTranscript: '',
    exactErrorCode: 'wispr-unconfigured',
    failureCategory: 'network_or_service_failure',
    failureCategoryLabel: 'C. Network / speech service failure',
    tanglishNote: null,
    recentEvents: ['wispr:disabled-placeholder'],
    updatedAt: Date.now(),
  };

  public get capabilities(): AsrProviderCapabilities {
    return {
      supportsStreaming: true,
      supportsBatchAudio: true,
      requiresBackendCredentials: true,
      isEnabled: this.backendConfigured,
      statusReason: this.backendConfigured
        ? 'Backend reports Wispr configuration variables present (pending official Wispr protocol driver).'
        : 'Disabled placeholder: waiting for official Wispr developer access and backend credentials.',
      supportedLanguages: ['ta-IN', 'en-IN', 'hi-IN', 'te-IN'],
    };
  }

  public setBackendConfigured(enabledAndConfigured: boolean): void {
    this.backendConfigured = enabledAndConfigured;
  }

  public isSupported(_language: LanguageCode): boolean {
    return this.backendConfigured;
  }

  public getDiagnostics(): SpeechDiagnostics {
    return { ...this.diagnostics, recentEvents: [...this.diagnostics.recentEvents] };
  }

  public async startListening(
    options: SpeechListenOptions,
    callbacks: SpeechRecognitionCallbacks
  ): Promise<void> {
    this.diagnostics = {
      provider: 'wispr_api',
      providerName: this.name,
      language: options.language,
      connectionStatus: 'disabled',
      recognitionStarted: false,
      audioStarted: true,
      soundDetected: false,
      speechDetected: false,
      partialTranscript: '',
      finalTranscript: '',
      exactErrorCode: 'wispr-unconfigured',
      failureCategory: 'network_or_service_failure',
      failureCategoryLabel: 'C. Network / speech service failure',
      tanglishNote: null,
      recentEvents: ['wispr:disabled-placeholder', 'wav-recording:preserved'],
      updatedAt: Date.now(),
    };
    callbacks.onDiagnosticsUpdate?.(this.getDiagnostics());
    callbacks.onError?.({
      type: 'service-unavailable',
      failureCategory: 'network_or_service_failure',
      errorCode: 'wispr-unconfigured',
      message: 'Wispr Voice Interface API is a disabled placeholder (no official developer access or backend credentials configured).',
      suggestion:
        'Your WAV microphone recording continues safely. Switch to Web Speech, or type/replay the audio manually.',
    });
  }

  /**
   * Future streaming audio chunk ingestion hook.
   * When official Wispr streaming documentation and backend proxy `/ws/speech/stream` are added,
   * PCM/WAV chunks from AudioRecorderService will be forwarded here over the authenticated backend tunnel.
   */
  public async pushStreamChunk(_chunk: AsrStreamChunk): Promise<void> {
    throw new Error(
      'Wispr Voice Interface API streaming is not active: waiting for official API specification and backend credentials.'
    );
  }

  public async stopListening(): Promise<void> {
    // No active remote Wispr stream; WAV capture stops cleanly via SpeechManager
  }

  public cancelListening(): void {
    // Nothing active to abort
  }
}
