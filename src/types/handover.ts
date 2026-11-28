export type LanguageCode = 'en-IN' | 'hi-IN' | 'ta-IN' | 'ta-EN' | 'te-IN';

export interface LanguageOption {
  code: LanguageCode;
  label: string;
  nativeLabel: string;
  flag: string;
  samplePhrase: string;
}

export type ReportDeliveryStatus =
  | 'DRAFT'
  | 'RECORDED'
  | 'QUEUED'
  | 'SENDING'
  | 'UPLOADING'
  | 'SENT_TO_SERVER'
  | 'RECEIVED_BY_HOSPITAL'
  | 'ACKNOWLEDGED'
  | 'FAILED'
  // Backward compatibility aliases
  | 'QUEUED_OFFLINE'
  | 'SENT'
  | 'DELIVERED';

export type ReportStatus = ReportDeliveryStatus | 'READ_BACK_PENDING';

export type CasePriority = 'CRITICAL' | 'URGENT' | 'STABLE';

export type FieldVerificationState = 'confirmed' | 'unverified' | 'missing' | 'corrected';

export interface FieldValue<T> {
  value: T | null;
  state: FieldVerificationState;
  sourceText?: string;
  note?: string;
}

export interface ExtractedReportFields {
  age: FieldValue<number>;
  gender: FieldValue<'male' | 'female' | 'other'>;
  incidentType: FieldValue<string>;
  consciousness: FieldValue<string>;
  injuryDescription: FieldValue<string>;
  bp: FieldValue<string>;
  pulse: FieldValue<number>;
  spo2: FieldValue<number>;
  respiratoryRate: FieldValue<number>;
  interventions: FieldValue<string>;
  etaMinutes: FieldValue<number>;
}

export interface Vitals {
  bp: string | null;      // e.g. "80/50"
  pulse: number | null;   // e.g. 110
  spo2: number | null;    // e.g. 98
  respiratory_rate?: number | null;
}

export interface VitalsTrendPoint {
  timestamp: string;
  epochMs: number;
  bp?: string | null;
  bpSys?: number | null;
  bpDia?: number | null;
  pulse?: number | null;
  spo2?: number | null;
  label?: string;
}

export interface ExtractedClinicalData {
  age: number | null;
  gender: 'male' | 'female' | 'other' | null;
  incident_type?: string | null;
  consciousness?: string | null;
  injury_condition: string | null;
  vitals: Vitals;
  interventions: string | null;
  eta_minutes: number | null;
}

export interface SourceMappings {
  [key: string]: string | undefined;
  age?: string;
  gender?: string;
  incident_type?: string;
  consciousness?: string;
  injury_condition?: string;
  bp?: string;
  pulse?: string;
  spo2?: string;
  respiratory_rate?: string;
  interventions?: string;
  eta_minutes?: string;
}

export interface FieldFlags {
  missing_fields: string[];
  unclear_fields: string[];
}

export interface AuditLogEntry {
  id: string;
  timestamp: string; // ISO 8601
  epochMs: number;
  actor: 'PARAMEDIC' | 'HOSPITAL' | 'SYSTEM';
  action: string;
  details: string;
  rawTranscriptSnippet?: string;
}

export interface HospitalReply {
  id: string;
  reportId?: string;
  timestamp: string;
  message: string;
  category: 'trauma_bay' | 'specialist' | 'blood_bank' | 'general' | 'voice_reply';
  acknowledgedBy?: string;
}

export interface SuggestedPreparation {
  id: string;
  label: string;
  department: string;
  assigned: boolean;
  ruleTrigger: string;
}

export interface ReportUpdateEntry {
  id: string;
  text: string;
  timestamp: string;
  language?: LanguageCode;
  category?: 'vitals' | 'treatment' | 'condition' | 'eta' | 'general';
}

export interface HandoverReport {
  id: string;
  clientMessageId?: string;
  ambulanceId: string;
  paramedicName: string;
  hospitalDestination: string;
  createdAt: string;
  updatedAt: string;
  status: ReportStatus;
  priority: CasePriority;
  priorityReason: string;
  
  // The verbatim source of truth
  originalReport: string;
  editedTranscript?: string;
  updatesList: ReportUpdateEntry[];

  // Audio recording & Speech metadata
  audioUrl?: string;
  audioDurationSeconds?: number;
  audioUploadError?: string;
  speechLanguage?: LanguageCode;
  speechProvider?: string;
  isTranscriptEdited?: boolean;

  // Typed verification state fields
  fields: ExtractedReportFields;

  // Compatibility container for legacy components & test suites
  data: ExtractedClinicalData;
  sourceMappings: SourceMappings;
  flags: FieldFlags;
  
  // Vitals history / trends
  vitalsTrend: VitalsTrendPoint[];
  
  // Suggested preparations (operational guidance only)
  preparations: SuggestedPreparation[];

  // Full transcript history
  fullTranscript: string;
  transcriptsList: Array<{
    id: string;
    text: string;
    timestamp: string;
    language: LanguageCode;
    isFollowUp: boolean;
  }>;
  
  // Workflow timing
  readBackRequestedAt?: string;
  confirmedAt?: string;
  transmittedAt?: string;
  sentToServerAt?: string;
  receivedByHospitalAt?: string;
  deliveredAt?: string;
  acknowledgedAt?: string;
  acknowledgedBy?: string;
  responseTimeSeconds?: number;
  
  // Hospital communication
  hospitalReplies: HospitalReply[];
  
  // Audit log
  auditLog: AuditLogEntry[];
}
