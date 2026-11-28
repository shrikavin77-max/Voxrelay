/**
 * Network & Real-Time Telemetry Client for VOXRELAY.
 * Manages WebSocket connections, exponential backoff reconnection, heartbeat keep-alive,
 * REST API calls, audio uploads, and report normalization between backend & frontend schemas.
 */

import type { HandoverReport } from '../../types/handover';
import type {
  ConnectionState,
  ClientRole,
  TelemetryEventMessage,
  NetworkEventListener,
  ConnectionStateListener,
} from './types';
import { clinicalParser } from '../parserService';

export class NetworkManager {
  private ws: WebSocket | null = null;
  private connectionState: ConnectionState = 'DISCONNECTED';
  private clientRole: ClientRole = 'general';
  private deviceId: string;
  private eventListeners: Set<NetworkEventListener> = new Set();
  private stateListeners: Set<ConnectionStateListener> = new Set();

  private reconnectAttempts = 0;
  private maxReconnectAttempts = 20;
  private reconnectTimeout: number | null = null;
  private heartbeatInterval: number | null = null;
  private isSimulatedOffline = false;

  private apiBaseUrl: string;
  private wsBaseUrl: string;

  constructor() {
    this.deviceId = 'dev_' + Math.random().toString(36).substring(2, 9);

    const envBase =
      (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_BASE_URL) || '';

    if (envBase) {
      this.apiBaseUrl = envBase.replace(/\/$/, '');
      const wsProto = this.apiBaseUrl.startsWith('https') ? 'wss:' : 'ws:';
      const host = this.apiBaseUrl.replace(/^https?:\/\//, '');
      this.wsBaseUrl = `${wsProto}//${host}/ws/telemetry`;
    } else if (typeof window !== 'undefined') {
      const isHttps = window.location.protocol === 'https:';
      const host = window.location.host;
      this.apiBaseUrl = '';
      this.wsBaseUrl = `${isHttps ? 'wss:' : 'ws:'}//${host}/ws/telemetry`;
    } else {
      this.apiBaseUrl = 'http://localhost:8000';
      this.wsBaseUrl = 'ws://localhost:8000/ws/telemetry';
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.handleSystemOnline());
      window.addEventListener('offline', () => this.handleSystemOffline());
    }
  }

  public getApiBaseUrl(): string {
    return this.apiBaseUrl;
  }

  public isStaticPagesMode(): boolean {
    return (
      typeof window !== 'undefined' &&
      window.location.hostname.endsWith('github.io') &&
      !this.apiBaseUrl
    );
  }

  public setCustomBackendUrl(httpUrl: string) {
    this.apiBaseUrl = httpUrl.replace(/\/$/, '');
    const wsProto = this.apiBaseUrl.startsWith('https') ? 'wss:' : 'ws:';
    const host = this.apiBaseUrl.replace(/^https?:\/\//, '');
    this.wsBaseUrl = `${wsProto}//${host}/ws/telemetry`;
    if (this.connectionState === 'CONNECTED') {
      this.disconnect();
      this.connect(this.clientRole);
    }
  }

  public getDeviceId(): string {
    return this.deviceId;
  }

  public getConnectionState(): ConnectionState {
    if (this.isSimulatedOffline) return 'OFFLINE_SIMULATED';
    return this.connectionState;
  }

  public isConnected(): boolean {
    return !this.isSimulatedOffline && this.connectionState === 'CONNECTED';
  }

  public setSimulatedOffline(offline: boolean, onRestored?: () => void) {
    const wasOffline = !this.isConnected();
    this.isSimulatedOffline = offline;

    if (offline) {
      this.clearTimers();
      this.updateState('OFFLINE_SIMULATED');
      if (this.ws) {
        try {
          this.ws.close();
        } catch {
          // ignore
        }
        this.ws = null;
      }
    } else {
      this.reconnectAttempts = 0;
      this.updateState('CONNECTING');
      this.connect(this.clientRole);
      if (wasOffline && onRestored) {
        onRestored();
      }
    }
  }

  public connect(role: ClientRole = 'general') {
    if (this.isSimulatedOffline) {
      this.updateState('OFFLINE_SIMULATED');
      return;
    }

    if (typeof window === 'undefined' || this.isStaticPagesMode()) {
      this.updateState('DISCONNECTED');
      return;
    }
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) && this.clientRole === role) {
      return;
    }

    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    this.clientRole = role;
    this.clearTimers();
    this.updateState(this.reconnectAttempts > 0 ? 'RECONNECTING' : 'CONNECTING');

    try {
      const url = `${this.wsBaseUrl}?role=${encodeURIComponent(role)}&device_id=${encodeURIComponent(this.deviceId)}`;
      this.ws = new WebSocket(url);

      this.ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.updateState('CONNECTED');
        this.startHeartbeat();
      };

      this.ws.onmessage = (event) => {
        try {
          const data: TelemetryEventMessage = JSON.parse(event.data);
          if (data.type === 'REPORT_CREATED' && data.payload) {
            data.payload = this.normalizeReport(data.payload);
          } else if (data.type === 'REPORT_ACKNOWLEDGED' && data.payload?.report) {
            data.payload.report = this.normalizeReport(data.payload.report);
          } else if (data.type === 'REPORT_DELIVERY_RECEIPT' && data.payload?.report) {
            data.payload.report = this.normalizeReport(data.payload.report);
          } else if (data.type === 'TRANSCRIPT_UPDATED' && data.payload?.report) {
            data.payload.report = this.normalizeReport(data.payload.report);
          }
          this.notifyEventListeners(data);
        } catch (e) {
          console.warn('[VOXRELAY Network] Malformed WebSocket message:', e);
        }
      };

      this.ws.onclose = () => {
        this.stopHeartbeat();
        if (!this.isSimulatedOffline) {
          this.updateState('DISCONNECTED');
          this.scheduleReconnect();
        }
      };

      this.ws.onerror = () => {
        // Handled cleanly by onclose reconnect flow
      };
    } catch {
      this.updateState('DISCONNECTED');
      this.scheduleReconnect();
    }
  }

  public disconnect() {
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.updateState('DISCONNECTED');
  }

  public sendWebSocketMessage(type: string, payload: any): boolean {
    if (!this.isConnected() || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify({ type, payload, timestamp: new Date().toISOString() }));
      return true;
    } catch (err) {
      console.warn('[VOXRELAY Network] Failed to send WebSocket message:', err);
      return false;
    }
  }

  public subscribe(listener: NetworkEventListener): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  public onConnectionChange(listener: ConnectionStateListener): () => void {
    this.stateListeners.add(listener);
    listener(this.getConnectionState());
    return () => this.stateListeners.delete(listener);
  }

  /**
   * Normalizes backend SQLite/FastAPI report dictionaries (supporting both camelCase and legacy snake_case)
   * into a complete HandoverReport object safe for all UI components.
   */
  public normalizeReport(raw: any): HandoverReport {
    if (!raw) return raw;
    const defaultFields = clinicalParser.createDefaultFields();
    const fields = { ...defaultFields, ...(raw.fields || {}) };
    const data = raw.data || {
      age: fields.age?.value ?? null,
      gender: fields.gender?.value ?? null,
      incident_type: fields.incidentType?.value ?? null,
      consciousness: fields.consciousness?.value ?? null,
      injury_condition: fields.injuryDescription?.value ?? null,
      vitals: {
        bp: fields.bp?.value ?? null,
        pulse: fields.pulse?.value ?? null,
        spo2: fields.spo2?.value ?? null,
        respiratory_rate: fields.respiratoryRate?.value ?? null,
      },
      interventions: fields.interventions?.value ?? null,
      eta_minutes: fields.etaMinutes?.value ?? null,
    };

    const id = raw.id;
    const rawAudioUrl =
      raw.audioUrl ||
      (raw.audio_filename || raw.audioFilename ? `${this.apiBaseUrl}/api/reports/${encodeURIComponent(id)}/audio` : undefined);

    const originalReport = raw.originalReport ?? raw.original_report ?? '';
    const createdAt = raw.createdAt ?? raw.created_at ?? new Date().toISOString();
    const updatedAt = raw.updatedAt ?? raw.updated_at ?? createdAt;

    const repliesRaw = raw.hospitalReplies || raw.repliesList || [];
    const hospitalReplies = repliesRaw.map((r: any) => ({
      id: r.id,
      reportId: r.reportId || r.report_id || id,
      message: r.message,
      category: r.category || 'general',
      acknowledgedBy: r.acknowledgedBy || r.acknowledged_by || 'Apex Trauma',
      timestamp: r.timestamp,
    }));

    const updatesRaw = raw.updatesList || [];
    const updatesList = updatesRaw.map((u: any) => ({
      id: u.id,
      text: u.text,
      timestamp: u.timestamp,
      category: u.category || 'general',
    }));

    const preparations =
      raw.preparations && raw.preparations.length > 0
        ? raw.preparations
        : clinicalParser.generateSuggestedPreparations(data);

    return {
      id,
      clientMessageId: raw.clientMessageId ?? raw.client_message_id ?? id,
      ambulanceId: raw.ambulanceId ?? raw.ambulance_id ?? 'Ambulance-108',
      paramedicName: raw.paramedicName ?? raw.paramedic_name ?? 'Duty Paramedic',
      hospitalDestination: raw.hospitalDestination ?? raw.hospital_destination ?? 'City Trauma Apex Command',
      createdAt,
      updatedAt,
      status: raw.status || 'SENT_TO_SERVER',
      priority: raw.priority || 'URGENT',
      priorityReason: raw.priorityReason ?? raw.priority_reason ?? '',
      originalReport,
      editedTranscript: raw.editedTranscript ?? raw.edited_transcript ?? undefined,
      updatesList,
      audioUrl: rawAudioUrl,
      audioDurationSeconds: raw.audioDurationSeconds ?? raw.audio_duration_seconds ?? undefined,
      speechLanguage: raw.speechLanguage ?? raw.speech_language ?? 'ta-IN',
      speechProvider: raw.speechProvider ?? raw.speech_provider ?? 'webspeech',
      isTranscriptEdited: raw.isTranscriptEdited ?? raw.is_transcript_edited ?? false,
      fields,
      data,
      sourceMappings: raw.sourceMappings || {},
      flags: raw.flags || {
        missing_fields: Object.keys(fields).filter((k) => (fields as any)[k]?.state === 'missing'),
        unclear_fields: Object.keys(fields).filter((k) => (fields as any)[k]?.state === 'unverified'),
      },
      vitalsTrend: raw.vitalsTrend || [],
      preparations,
      fullTranscript: raw.fullTranscript || raw.editedTranscript || raw.edited_transcript || originalReport,
      transcriptsList: raw.transcriptsList || [],
      acknowledgedAt: raw.acknowledgedAt ?? raw.acknowledged_at ?? undefined,
      acknowledgedBy: raw.acknowledgedBy ?? raw.acknowledged_by ?? undefined,
      hospitalReplies,
      auditLog: raw.auditLog || [],
    };
  }

  // -------------------------------------------------------------------------
  // REST API METHODS
  // -------------------------------------------------------------------------
  public async submitReport(
    report: Partial<HandoverReport>,
    audioBlob?: Blob | null
  ): Promise<{ success: boolean; report: HandoverReport; deliveryState: string; audioUploadError?: string }> {
    if (this.isSimulatedOffline) {
      throw new Error('NETWORK_OFFLINE_SIMULATED: Network dead-zone simulated');
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new Error('NETWORK_OFFLINE: Browser reports offline');
    }

    const payload = {
      id: report.id,
      client_message_id: report.clientMessageId || report.id,
      original_report: report.originalReport,
      ambulance_id: report.ambulanceId || 'Ambulance-108 (Rapid Unit)',
      paramedic_name: report.paramedicName || 'Duty Paramedic',
      hospital_destination: report.hospitalDestination || 'City Trauma Apex Command',
      speech_language: report.speechLanguage || 'ta-IN',
      speech_provider: report.speechProvider || 'webspeech',
      is_transcript_edited: report.isTranscriptEdited || false,
      audio_duration_seconds: report.audioDurationSeconds || null,
      priority: report.priority || 'URGENT',
      priority_reason: report.priorityReason,
      fields: report.fields,
      data: report.data,
    };

    const res = await fetch(`${this.apiBaseUrl}/api/reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      throw new Error(`Server returned HTTP ${res.status}: ${res.statusText}`);
    }

    const json = await res.json();
    let savedReport = this.normalizeReport(json.report);
    let audioUploadError: string | undefined;

    // Upload audio synchronously right after report text reaches server, so hospital receives playable audio reliably
    if (audioBlob && audioBlob.size > 0 && savedReport?.id) {
      try {
        const audioRes = await this.uploadCaseAudio(savedReport.id, audioBlob, report.audioDurationSeconds);
        if (audioRes?.report) {
          savedReport = this.normalizeReport(audioRes.report);
        } else if (audioRes?.audio_url) {
          savedReport.audioUrl = `${this.apiBaseUrl}${audioRes.audio_url}`;
        }
      } catch (err: any) {
        audioUploadError = err?.message || 'Audio upload failed';
        console.warn('[VOXRELAY] Audio upload failed after report text delivery:', audioUploadError);
      }
    }

    return {
      success: true,
      report: savedReport,
      deliveryState: json.delivery_state || 'SENT_TO_SERVER',
      audioUploadError,
    };
  }

  public async acknowledgeReport(reportId: string, acknowledgedBy = 'Apex Trauma Physician'): Promise<any> {
    if (this.isSimulatedOffline) {
      throw new Error('Offline simulated');
    }
    const res = await fetch(`${this.apiBaseUrl}/api/reports/${encodeURIComponent(reportId)}/acknowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ acknowledged_by: acknowledgedBy }),
    });
    if (!res.ok) {
      throw new Error(`Failed to acknowledge report: HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data.report) {
      data.report = this.normalizeReport(data.report);
    }
    return data;
  }

  public async sendHospitalReply(
    reportId: string,
    message: string,
    category = 'general',
    acknowledgedBy = 'Apex Trauma'
  ): Promise<any> {
    if (this.isSimulatedOffline) {
      throw new Error('Offline simulated');
    }
    const res = await fetch(`${this.apiBaseUrl}/api/reports/${encodeURIComponent(reportId)}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, category, acknowledged_by: acknowledgedBy }),
    });
    if (!res.ok) {
      throw new Error(`Failed to send hospital reply: HTTP ${res.status}`);
    }
    return res.json();
  }

  public async sendParamedicFollowUp(reportId: string, text: string, category = 'general'): Promise<any> {
    if (this.isSimulatedOffline) {
      throw new Error('Offline simulated');
    }
    const res = await fetch(`${this.apiBaseUrl}/api/reports/${encodeURIComponent(reportId)}/updates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, category }),
    });
    if (!res.ok) {
      throw new Error(`Failed to send update: HTTP ${res.status}`);
    }
    return res.json();
  }

  public async updateReportTranscript(reportId: string, transcript: string, editedBy = 'Hospital Staff'): Promise<any> {
    if (this.isSimulatedOffline) {
      throw new Error('Offline simulated');
    }
    const res = await fetch(`${this.apiBaseUrl}/api/reports/${encodeURIComponent(reportId)}/transcript`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript, edited_by: editedBy }),
    });
    if (!res.ok) {
      throw new Error(`Failed to update transcript: HTTP ${res.status}`);
    }
    const data = await res.json();
    if (data.report) {
      data.report = this.normalizeReport(data.report);
    }
    return data;
  }

  public async uploadCaseAudio(reportId: string, audioBlob: Blob, durationSeconds?: number): Promise<any> {
    const ext = audioBlob.type.includes('wav')
      ? 'wav'
      : audioBlob.type.includes('mp4')
      ? 'mp4'
      : audioBlob.type.includes('ogg')
      ? 'ogg'
      : 'webm';
    const formData = new FormData();
    formData.append('audio_file', audioBlob, `${reportId}.${ext}`);
    if (durationSeconds) {
      formData.append('duration_seconds', durationSeconds.toString());
    }

    const res = await fetch(`${this.apiBaseUrl}/api/reports/${encodeURIComponent(reportId)}/audio`, {
      method: 'POST',
      body: formData,
    });
    if (!res.ok) {
      throw new Error(`Audio upload failed: HTTP ${res.status}`);
    }
    return res.json();
  }

  public async fetchReports(): Promise<HandoverReport[]> {
    if (this.isStaticPagesMode()) {
      return [];
    }
    const res = await fetch(`${this.apiBaseUrl}/api/reports`);
    if (!res.ok) {
      throw new Error(`Failed to fetch reports: HTTP ${res.status}`);
    }
    const data = await res.json();
    return (data.reports || []).map((r: any) => this.normalizeReport(r));
  }

  public async batchSyncOutbox(reports: any[]): Promise<{ synced_count: number; reports: HandoverReport[] }> {
    const res = await fetch(`${this.apiBaseUrl}/api/reports/batch-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(reports),
    });
    if (!res.ok) {
      throw new Error(`Batch sync failed: HTTP ${res.status}`);
    }
    const data = await res.json();
    return {
      synced_count: data.synced_count ?? 0,
      reports: (data.reports || []).map((r: any) => this.normalizeReport(r)),
    };
  }

  // -------------------------------------------------------------------------
  // PRIVATE HELPERS
  // -------------------------------------------------------------------------
  private updateState(newState: ConnectionState) {
    if (this.connectionState !== newState) {
      this.connectionState = newState;
      this.stateListeners.forEach((fn) => fn(newState));
    }
  }

  private notifyEventListeners(message: TelemetryEventMessage) {
    this.eventListeners.forEach((fn) => {
      try {
        fn(message);
      } catch (e) {
        console.error('[VOXRELAY Network] Error in event listener:', e);
      }
    });
  }

  private scheduleReconnect() {
    if (this.isSimulatedOffline) return;
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      console.warn('[VOXRELAY Network] Max reconnection attempts reached. Waiting for network restore.');
      return;
    }

    const delay = Math.min(15000, 1000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts++;

    this.reconnectTimeout = window.setTimeout(() => {
      this.connect(this.clientRole);
    }, delay);
  }

  private startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatInterval = window.setInterval(() => {
      if (this.isConnected()) {
        this.sendWebSocketMessage('PING', {});
      }
    }, 15000);
  }

  private stopHeartbeat() {
    if (this.heartbeatInterval !== null) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
  }

  private clearTimers() {
    if (this.reconnectTimeout !== null) {
      clearTimeout(this.reconnectTimeout);
      this.reconnectTimeout = null;
    }
    this.stopHeartbeat();
  }

  private handleSystemOnline() {
    if (!this.isSimulatedOffline) {
      this.reconnectAttempts = 0;
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.updateState('CONNECTED');
        this.sendWebSocketMessage('PING', {});
      } else {
        this.connect(this.clientRole);
      }
    }
  }

  private handleSystemOffline() {
    this.updateState('DISCONNECTED');
  }
}

export const networkManager = new NetworkManager();
