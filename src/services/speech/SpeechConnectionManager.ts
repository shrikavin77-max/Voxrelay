/**
 * Speech Service Connection Manager for Sanjeevani-108.
 * Probes backend ASR availability, persists audio to IndexedDB before network calls,
 * prevents duplicate concurrent submissions, and never treats unconfigured ASR as live transcription.
 */

import type { LanguageCode } from '../../types/handover';
import { audioStorageQueue, type QueuedAudioRecord } from './AudioStorageQueue';

export type SpeechServiceStatus =
  | 'CONNECTED'      // Backend ASR credentials configured & ready
  | 'DEGRADED'       // Backend reachable without cloud ASR keys or temporarily unreachable
  | 'OFFLINE'        // Device offline; audio safely stored in IndexedDB
  | 'RETRYING'       // Retrying transcription with exponential backoff
  | 'DEMO_MODE';     // Synthetic clinical simulation mode

export type TranscriptionStage = 'idle' | 'uploading' | 'processing' | 'success' | 'error';

export interface BackendAsrProviderStatus {
  id: string;
  name: string;
  enabled: boolean;
  configured: boolean;
  status: string;
  supports_streaming?: boolean;
  supports_batch?: boolean;
  notes?: string;
}

export interface SpeechManagerStateListener {
  (state: {
    status: SpeechServiceStatus;
    isProcessing: boolean;
    transcriptionStage: TranscriptionStage;
    pendingQueueCount: number;
    lastError: string | null;
    isDemoMode: boolean;
    hasServerAsrCredentials: boolean;
    backendProviders: Record<string, BackendAsrProviderStatus>;
  }): void;
}

export class SpeechConnectionManager {
  private status: SpeechServiceStatus = 'DEGRADED';
  private hasServerAsrCredentials = false;
  private backendProviders: Record<string, BackendAsrProviderStatus> = {};
  private isProcessing = false;
  private transcriptionStage: TranscriptionStage = 'idle';
  private pendingQueueCount = 0;
  private lastError: string | null = null;
  private isDemoMode = false;
  private listeners: SpeechManagerStateListener[] = [];
  private inFlightTranscriptions = new Set<string>();
  private apiBase =
    (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL) || '';
  private checkInterval: number | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      try {
        const savedDemo = localStorage.getItem('voxrelay_demo_mode');
        this.isDemoMode = savedDemo === 'true';
      } catch {
        this.isDemoMode = false;
      }

      window.addEventListener('online', () => this.handleNetworkChange(true));
      window.addEventListener('offline', () => this.handleNetworkChange(false));

      this.refreshQueueCount();
      audioStorageQueue.subscribe(() => this.refreshQueueCount());

      if (!this.isStaticPagesMode()) {
        this.checkServiceAvailability();
        this.checkInterval = window.setInterval(() => this.checkServiceAvailability(), 20000);
      }
    }
  }

  private isStaticPagesMode(): boolean {
    return (
      typeof window !== 'undefined' &&
      window.location.hostname.endsWith('github.io') &&
      !this.apiBase
    );
  }

  public destroy(): void {
    if (this.checkInterval !== null) {
      clearInterval(this.checkInterval);
      this.checkInterval = null;
    }
  }

  public getStatus(): SpeechServiceStatus {
    return this.isDemoMode ? 'DEMO_MODE' : this.status;
  }

  public getHasServerAsrCredentials(): boolean {
    return this.hasServerAsrCredentials;
  }

  public getBackendProviders(): Record<string, BackendAsrProviderStatus> {
    return this.backendProviders;
  }

  public getTranscriptionStage(): TranscriptionStage {
    return this.transcriptionStage;
  }

  public resetTranscriptionStage(): void {
    this.transcriptionStage = 'idle';
    this.notifyListeners();
  }

  public getIsDemoMode(): boolean {
    return this.isDemoMode;
  }

  public setDemoMode(enabled: boolean) {
    this.isDemoMode = enabled;
    if (typeof window !== 'undefined') {
      localStorage.setItem('voxrelay_demo_mode', String(enabled));
    }
    this.notifyListeners();
  }

  public subscribe(listener: SpeechManagerStateListener): () => void {
    this.listeners.push(listener);
    listener({
      status: this.getStatus(),
      isProcessing: this.isProcessing,
      transcriptionStage: this.transcriptionStage,
      pendingQueueCount: this.pendingQueueCount,
      lastError: this.lastError,
      isDemoMode: this.isDemoMode,
      hasServerAsrCredentials: this.hasServerAsrCredentials,
      backendProviders: this.backendProviders,
    });
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notifyListeners() {
    const payload = {
      status: this.getStatus(),
      isProcessing: this.isProcessing,
      transcriptionStage: this.transcriptionStage,
      pendingQueueCount: this.pendingQueueCount,
      lastError: this.lastError,
      isDemoMode: this.isDemoMode,
      hasServerAsrCredentials: this.hasServerAsrCredentials,
      backendProviders: this.backendProviders,
    };
    this.listeners.forEach((l) => {
      try {
        l(payload);
      } catch (e) {
        console.error('[SpeechConnectionManager] Listener error:', e);
      }
    });
  }

  private async refreshQueueCount() {
    const pending = await audioStorageQueue.getPending();
    this.pendingQueueCount = pending.length;
    this.notifyListeners();
  }

  private handleNetworkChange(online: boolean) {
    if (!online) {
      this.status = 'OFFLINE';
      this.notifyListeners();
    } else {
      this.checkServiceAvailability();
    }
  }

  public async checkServiceAvailability(): Promise<{ ok: boolean; status: SpeechServiceStatus; hasCredentials: boolean }> {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.status = 'OFFLINE';
      this.hasServerAsrCredentials = false;
      this.notifyListeners();
      return { ok: false, status: 'OFFLINE', hasCredentials: false };
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);

      const res = await fetch(`${this.apiBase}/api/speech/health`, {
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        const data = await res.json();
        this.hasServerAsrCredentials = !!data.has_external_credentials;
        this.backendProviders = data.providers || {};
        this.status = this.hasServerAsrCredentials ? 'CONNECTED' : 'DEGRADED';
        this.lastError = null;
      } else {
        this.hasServerAsrCredentials = false;
        this.status = 'DEGRADED';
      }
    } catch {
      this.hasServerAsrCredentials = false;
      this.status = 'DEGRADED';
    }

    this.notifyListeners();
    return {
      ok: this.status === 'CONNECTED',
      status: this.status,
      hasCredentials: this.hasServerAsrCredentials,
    };
  }

  /**
   * Transcribes audio via backend ASR when configured (or demo mode when explicitly enabled).
   * Always saves audio to IndexedDB first so audio is never lost.
   */
  public async transcribeAudio(
    blob: Blob,
    language: LanguageCode,
    options: {
      recordId?: string;
      durationSeconds?: number;
      maxRetries?: number;
      isDemoOverride?: boolean;
      provider?: string;
    } = {}
  ): Promise<{ transcript: string; isDemo: boolean; provider: string; recordId: string }> {
    const maxRetries = options.maxRetries ?? 2;
    const isDemo = options.isDemoOverride ?? this.isDemoMode;

    let record: QueuedAudioRecord;
    if (options.recordId) {
      const existing = await audioStorageQueue.getById(options.recordId);
      record = existing || (await audioStorageQueue.enqueue(blob, options.durationSeconds || 1, language));
    } else {
      record = await audioStorageQueue.enqueue(blob, options.durationSeconds || 1, language);
    }

    if (this.inFlightTranscriptions.has(record.id)) {
      throw new Error(`Transcription already in progress for recording ${record.id}`);
    }

    this.inFlightTranscriptions.add(record.id);
    this.isProcessing = true;
    this.transcriptionStage = 'uploading';
    await audioStorageQueue.updateStatus(record.id, 'processing');
    this.notifyListeners();

    let attempt = 0;
    let lastErrMessage = '';

    while (attempt <= maxRetries) {
      try {
        if (attempt > 0) {
          this.status = 'RETRYING';
          this.transcriptionStage = 'uploading';
          this.notifyListeners();
          const backoffMs = Math.min(1000 * Math.pow(2, attempt - 1), 6000);
          await new Promise((r) => setTimeout(r, backoffMs));
        }

        const result = await this.callTranscribeApi(blob, language, isDemo, options.provider);

        await audioStorageQueue.updateStatus(record.id, 'completed', {
          transcript: result.transcript,
          isSimulated: result.isDemo,
        });

        this.status = isDemo ? 'DEMO_MODE' : 'CONNECTED';
        this.hasServerAsrCredentials = true;
        this.lastError = null;
        this.inFlightTranscriptions.delete(record.id);
        this.isProcessing = false;
        this.transcriptionStage = result.transcript ? 'success' : 'error';
        await this.refreshQueueCount();

        return {
          transcript: result.transcript,
          isDemo: result.isDemo,
          provider: result.provider,
          recordId: record.id,
        };
      } catch (err: any) {
        lastErrMessage = err?.message || 'Speech service unavailable';
        // Do not retry deterministic client, auth, silence, or unconfigured-key failures
        if (err?.nonRetryable) {
          break;
        }
        attempt++;
        if (attempt > maxRetries) {
          break;
        }
      }
    }

    this.inFlightTranscriptions.delete(record.id);
    this.isProcessing = false;
    this.transcriptionStage = 'error';
    this.status = typeof navigator !== 'undefined' && !navigator.onLine ? 'OFFLINE' : 'DEGRADED';
    this.lastError = lastErrMessage;

    await audioStorageQueue.updateStatus(record.id, 'failed', {
      lastError: lastErrMessage,
    });
    await this.refreshQueueCount();

    throw new Error(lastErrMessage);
  }

  private async callTranscribeApi(
    blob: Blob,
    language: LanguageCode,
    isDemo: boolean,
    provider?: string
  ): Promise<{ transcript: string; isDemo: boolean; provider: string }> {
    const ext = blob.type.includes('wav') ? 'wav' : 'webm';
    const formData = new FormData();
    formData.append('audio_file', blob, `emergency_recording.${ext}`);
    formData.append('language', language);
    formData.append('demo_mode', String(isDemo));
    if (provider) {
      formData.append('provider', provider);
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 35000);

    try {
      // Transition cleanly from uploading payload construction to backend processing
      this.transcriptionStage = 'processing';
      this.notifyListeners();

      const response = await fetch(`${this.apiBase}/api/speech/transcribe`, {
        method: 'POST',
        body: formData,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const data = await response.json().catch(() => ({}));

      if (response.status === 503 || data.available === false) {
        const err: any = new Error(
          data.notes || 'Server ASR credentials (OPENAI_API_KEY) are not configured. WAV audio is preserved locally.'
        );
        err.nonRetryable = true;
        throw err;
      }

      if (
        response.status === 400 ||
        response.status === 401 ||
        response.status === 413 ||
        response.status === 415 ||
        response.status === 422
      ) {
        const err: any = new Error(
          data.notes || data.detail || `Speech upload rejected (HTTP ${response.status})`
        );
        err.nonRetryable = true;
        throw err;
      }

      if (!response.ok) {
        throw new Error(data.notes || data.detail || `Speech service returned HTTP ${response.status}`);
      }

      return {
        transcript: data.transcript || '',
        isDemo: !!data.is_demo_mode || isDemo,
        provider: data.provider || 'openai_whisper',
      };
    } catch (fetchErr: any) {
      clearTimeout(timeoutId);
      if (fetchErr.name === 'AbortError') {
        throw new Error('OpenAI Whisper transcription timed out after 35s');
      }
      throw fetchErr;
    }
  }
}

export const speechConnectionManager = new SpeechConnectionManager();
