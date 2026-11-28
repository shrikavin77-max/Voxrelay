/**
 * Network & Telemetry Transports Type Definitions for VOXRELAY.
 */

import type { HandoverReport, ReportDeliveryStatus } from '../../types/handover';

export type ConnectionState =
  | 'CONNECTING'
  | 'CONNECTED'
  | 'RECONNECTING'
  | 'DISCONNECTED'
  | 'OFFLINE_SIMULATED';

export type ClientRole = 'ambulance' | 'hospital' | 'general';

export interface TelemetryEventMessage {
  type:
    | 'REPORT_CREATED'
    | 'REPORT_DELIVERY_RECEIPT'
    | 'REPORT_ACKNOWLEDGED'
    | 'HOSPITAL_DIRECTIVE'
    | 'PARAMEDIC_UPDATE'
    | 'TRANSCRIPT_UPDATED'
    | 'AUDIO_ATTACHED'
    | 'CONNECTION_ESTABLISHED'
    | 'PING'
    | 'PONG'
    | 'ERROR';
  payload: any;
  timestamp: string;
}

export interface OutboxItem {
  id: string; // queue item id
  clientMessageId: string;
  report: HandoverReport;
  queuedAt: string;
  retryCount: number;
  deliveryState: ReportDeliveryStatus;
  lastError?: string;
  hasAudioAttachment?: boolean;
}

export type NetworkEventListener = (event: TelemetryEventMessage) => void;
export type ConnectionStateListener = (state: ConnectionState) => void;
