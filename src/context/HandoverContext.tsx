/**
 * Global Handover Context for Sanjeevani-108 / VOXRELAY.
 * Unified React state management with FastAPI + WebSocket real-time hub,
 * durable outbox + IndexedDB audio persistence, and same-browser tab fallback.
 */

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import type {
  HandoverReport,
  LanguageCode,
  HospitalReply,
  ExtractedClinicalData,
  ExtractedReportFields,
  SourceMappings,
  CasePriority,
} from '../types/handover';
import { clinicalParser } from '../services/parserService';
import { soundService } from '../services/audioService';
import { speechService } from '../services/speechSynthesis';
import { speechManager } from '../services/speech/SpeechManager';
import { audioRecorder, type MicDiagnosticResult } from '../services/speech/AudioRecorderService';
import {
  speechConnectionManager,
  type SpeechServiceStatus,
  type BackendAsrProviderStatus,
  type TranscriptionStage,
} from '../services/speech/SpeechConnectionManager';
import { audioStorageQueue, type QueuedAudioRecord } from '../services/speech/AudioStorageQueue';
import type { SpeechProviderType, SpeechError, SpeechDiagnostics } from '../services/speech/types';
import { realtimeSync } from '../services/syncService';
import type { SyncMessage } from '../services/syncService';
import { offlineQueue } from '../services/offlineQueue';
import { networkManager, outboxManager, type ConnectionState, type OutboxItem } from '../services/network';

export type AppRoute = 'paramedic' | 'hospital' | 'demo' | 'tests' | 'test-speech';

export interface GuidedDemoStep {
  step: number;
  total: number;
  title: string;
  description: string;
  actionHint?: string;
}

interface HandoverContextValue {
  // Routing
  currentRoute: AppRoute;
  navigateTo: (route: AppRoute) => void;

  // Language & Voice
  language: LanguageCode;
  setLanguage: (lang: LanguageCode) => void;
  isListening: boolean;
  isSpeaking: boolean;
  liveTranscript: string;
  setLiveTranscript: (t: string) => void;
  micVolume: number;
  recordingDuration: number;
  recordedAudioUrl: string | null;
  recordedAudioBlob: Blob | null;
  speechProviderType: SpeechProviderType;
  setSpeechProviderType: (p: SpeechProviderType) => void;
  speechError: SpeechError | null;
  speechDiagnostics: SpeechDiagnostics;
  backendAsrProviders: Record<string, BackendAsrProviderStatus>;
  dismissSpeechError: () => void;
  clearRecordedAudio: () => void;
  startVoiceInput: () => Promise<void>;
  stopVoiceInput: () => Promise<void>;

  // Microphone Hardware Diagnostics
  audioInputDevices: MediaDeviceInfo[];
  selectedMicDeviceId: string | null;
  selectMicDevice: (id: string | null) => void;
  activeMicLabel: string;
  micPermissionStatus: 'granted' | 'denied' | 'prompt' | 'unknown';
  lastAudioMetrics: { peakAmplitude: number; rmsAmplitude: number; isSilent: boolean; isLowLevel: boolean } | null;
  refreshAudioDevices: () => Promise<void>;
  runMicTest: () => Promise<MicDiagnosticResult>;

  // Resilient Speech & Offline Audio Queue
  speechServiceStatus: SpeechServiceStatus;
  hasServerAsrCredentials: boolean;
  isSpeechProcessing: boolean;
  transcriptionStage: TranscriptionStage;
  queuedAudioRecords: QueuedAudioRecord[];
  retryQueuedAudio: (recordId: string) => Promise<void>;
  discardQueuedAudio: (recordId: string) => Promise<void>;
  isDemoMode: boolean;
  toggleDemoMode: (enabled?: boolean) => void;

  // Paramedic State & Actions
  activeReport: HandoverReport | null;
  hospitalBannerReply: HospitalReply | null;
  sendEmergencyReport: (
    text: string,
    options?: {
      simulateFailure?: boolean;
      audioUrl?: string;
      audioDurationSeconds?: number;
      isTranscriptEdited?: boolean;
      overrideFields?: ExtractedReportFields;
      overrideData?: ExtractedClinicalData;
      overrideSourceMappings?: SourceMappings;
    }
  ) => Promise<HandoverReport>;
  sendParamedicFollowUp: (text: string, category?: 'vitals' | 'treatment' | 'condition' | 'eta' | 'general') => Promise<void>;
  dismissHospitalBanner: () => void;
  startNewCase: () => void;

  // Network & Durable Outbox Telemetry
  connectionState: ConnectionState;
  backendError: string | null;
  dismissBackendError: () => void;
  outboxItems: OutboxItem[];
  flushOutbox: () => Promise<void>;
  isOffline: boolean;
  toggleOfflineSimulation: (val: boolean) => void;

  // Hospital State & Actions
  allHospitalCases: HandoverReport[];
  selectedCaseId: string;
  setSelectedCaseId: (id: string) => void;
  hospitalVoiceReadout: boolean;
  setHospitalVoiceReadout: (val: boolean) => void;
  isAlertAudioActive: boolean;
  toggleHospitalAlert: (active: boolean) => void;
  acknowledgeReport: (reportId?: string) => Promise<boolean>;
  sendHospitalQuickReply: (
    message: string,
    category?: 'trauma_bay' | 'specialist' | 'blood_bank' | 'general' | 'voice_reply',
    reportId?: string
  ) => Promise<boolean>;
  hospitalActionError: string | null;
  dismissHospitalActionError: () => void;
  updateCaseTranscript: (reportId: string, transcript: string) => Promise<boolean>;
  togglePreparationItem: (caseId: string, prepId: string) => void;
  copySbarSummary: (report: HandoverReport) => string;

  // Demonstration Controller
  isGuidedDemoActive: boolean;
  guidedStep: GuidedDemoStep | null;
  runGuidedDemo: () => Promise<void>;
  cancelGuidedDemo: () => void;

  // System Controls
  loadDemoReport: (customText?: string) => void;
  resetAll: () => void;
}

const SEED_CASES: HandoverReport[] = [
  {
    id: 'AMB-KA-102',
    ambulanceId: 'Ambulance-102 (Central Rapid Unit)',
    paramedicName: 'Ramesh K. (EMT-B)',
    hospitalDestination: 'City Trauma Center (Apex Level 1)',
    createdAt: new Date(Date.now() - 1000 * 60 * 14).toISOString(),
    updatedAt: new Date(Date.now() - 1000 * 60 * 4).toISOString(),
    status: 'ACKNOWLEDGED',
    priority: 'URGENT',
    priorityReason: 'Rule-based flag: Acute coronary syndrome evaluation',
    originalReport:
      '62 year old male, crushing retrosternal chest pain radiating to left arm, BP 130/85, pulse 94, SpO2 96 percent, Aspirin chewed, ETA 5 minutes.',
    updatesList: [],
    fields: {
      age: { value: 62, state: 'confirmed', sourceText: '62 year old' },
      gender: { value: 'male', state: 'confirmed', sourceText: 'male' },
      incidentType: { value: 'Acute Cardiac Event', state: 'confirmed', sourceText: 'chest pain' },
      consciousness: { value: 'alert', state: 'confirmed', sourceText: 'alert' },
      injuryDescription: { value: 'crushing retrosternal chest pain', state: 'confirmed', sourceText: 'chest pain' },
      bp: { value: '130/85', state: 'confirmed', sourceText: 'BP 130/85' },
      pulse: { value: 94, state: 'confirmed', sourceText: 'pulse 94' },
      spo2: { value: 96, state: 'confirmed', sourceText: 'SpO2 96 percent' },
      respiratoryRate: { value: null, state: 'missing' },
      interventions: { value: 'Aspirin chewed, Nitro given', state: 'confirmed', sourceText: 'Aspirin chewed' },
      etaMinutes: { value: 5, state: 'confirmed', sourceText: 'ETA 5 minutes' },
    },
    data: {
      age: 62,
      gender: 'male',
      injury_condition: 'Crushing retrosternal chest pain radiating to left arm',
      vitals: {
        bp: '130/85',
        pulse: 94,
        spo2: 96,
      },
      interventions: 'Aspirin 325mg chewed, Sublingual Nitroglycerin x1, IV access secured',
      eta_minutes: 5,
    },
    sourceMappings: {
      age: '62 year old',
      gender: 'male',
      injury_condition: 'crushing retrosternal chest pain',
      bp: '130/85',
      pulse: '94 bpm',
      spo2: '96 percent',
      interventions: 'Aspirin chewed, Nitro given',
      eta_minutes: '5 minutes',
    },
    flags: { missing_fields: ['respiratory_rate'], unclear_fields: [] },
    vitalsTrend: [],
    preparations: [
      {
        id: 'ecg_cart',
        label: '12-Lead ECG Machine Pre-Positioned at Bay 3',
        department: 'Emergency Medicine',
        assigned: true,
        ruleTrigger: 'Chest pain reported',
      },
      {
        id: 'cath_lab',
        label: 'Cardiac Catheterization Team on Alert',
        department: 'Cardiology',
        assigned: true,
        ruleTrigger: 'Ischemic risk factor',
      },
    ],
    fullTranscript:
      '62 year old male, crushing retrosternal chest pain radiating to left arm, BP 130/85, pulse 94, SpO2 96 percent, Aspirin chewed, ETA 5 minutes.',
    transcriptsList: [],
    hospitalReplies: [
      {
        id: 'rep_1',
        timestamp: new Date(Date.now() - 1000 * 60 * 8).toISOString(),
        message: 'Cath lab notified. Direct entry to Resus Bay 3.',
        category: 'specialist',
        acknowledgedBy: 'Dr. Anita Rao',
      },
    ],
    auditLog: [],
    confirmedAt: new Date(Date.now() - 1000 * 60 * 14).toISOString(),
    deliveredAt: new Date(Date.now() - 1000 * 60 * 14).toISOString(),
    acknowledgedAt: new Date(Date.now() - 1000 * 60 * 13).toISOString(),
  },
];

const HandoverContext = createContext<HandoverContextValue | null>(null);

export const HandoverProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const getBasePath = () => {
    const raw = (typeof import.meta !== 'undefined' && (import.meta as any).env?.BASE_URL) || '/';
    return raw.replace(/\/$/, '');
  };

  const resolveInitialRoute = (): AppRoute => {
    if (typeof window === 'undefined') return 'paramedic';
    const params = new URLSearchParams(window.location.search);
    const redirectedPath = params.get('p') || '';
    const path = `${window.location.pathname} ${redirectedPath}`.toLowerCase();
    const hash = window.location.hash.toLowerCase();

    if (path.includes('test-speech') || hash.includes('test-speech') || path.includes('bench') || hash.includes('bench')) return 'test-speech';
    if (path.includes('hospital') || hash.includes('hospital')) return 'hospital';
    if (path.includes('demo') || hash.includes('demo')) return 'demo';
    if (path.includes('tests') || hash.includes('tests') || path.includes('test')) return 'tests';
    return 'paramedic';
  };

  const [currentRoute, setCurrentRoute] = useState<AppRoute>(resolveInitialRoute);
  const currentRouteRef = useRef<AppRoute>(currentRoute);

  const navigateTo = useCallback((route: AppRoute) => {
    setCurrentRoute(route);
    currentRouteRef.current = route;
    soundService.stopHospitalAlert();
    speechService.cancel();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('voxrelay-stop-all-playback'));
      window.history.pushState({}, '', `${getBasePath()}/${route}`);
    }
  }, []);

  useEffect(() => {
    const handlePopState = () => setCurrentRoute(resolveInitialRoute());
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('hashchange', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('hashchange', handlePopState);
    };
  }, []);

  // Language & Voice State
  const [language, setLanguageState] = useState<LanguageCode>('en-IN');
  const languageRef = useRef<LanguageCode>(language);
  const [isListening, setIsListening] = useState(false);
  const isSpeaking = false;
  const [liveTranscript, setLiveTranscript] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem('voxrelay_paramedic_draft_transcript') || '';
      } catch {
        return '';
      }
    }
    return '';
  });
  const liveTranscriptRef = useRef(liveTranscript);
  const [micVolume, setMicVolume] = useState(0);
  const [recordingDuration, setRecordingDuration] = useState(0);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(null);
  const [recordedAudioBlob, setRecordedAudioBlob] = useState<Blob | null>(null);
  const [speechProviderType, setSpeechProviderTypeState] = useState<SpeechProviderType>(() =>
    speechManager.getActiveProviderType()
  );
  const [speechError, setSpeechErrorState] = useState<SpeechError | null>(null);
  const speechErrorRef = useRef<SpeechError | null>(null);
  const [speechDiagnostics, setSpeechDiagnostics] = useState<SpeechDiagnostics>(() =>
    speechManager.getDiagnostics()
  );

  // Microphone Hardware & Diagnostics State
  const [audioInputDevices, setAudioInputDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedMicDeviceId, setSelectedMicDeviceId] = useState<string | null>(() =>
    audioRecorder.getSelectedDeviceId()
  );
  const [activeMicLabel, setActiveMicLabel] = useState<string>(() =>
    audioRecorder.getActiveDeviceLabel()
  );
  const [micPermissionStatus, setMicPermissionStatus] = useState<'granted' | 'denied' | 'prompt' | 'unknown'>('unknown');
  const [lastAudioMetrics, setLastAudioMetrics] = useState<{
    peakAmplitude: number;
    rmsAmplitude: number;
    isSilent: boolean;
    isLowLevel: boolean;
  } | null>(null);

  const refreshAudioDevices = useCallback(async () => {
    const [devs, perm] = await Promise.all([
      audioRecorder.enumerateAudioInputDevices(),
      audioRecorder.getPermissionStatus(),
    ]);
    setAudioInputDevices(devs);
    setMicPermissionStatus(perm);
    const currentSelected = audioRecorder.getSelectedDeviceId();
    if (
      currentSelected &&
      devs.length > 0 &&
      devs.some((d) => Boolean(d.deviceId)) &&
      !devs.some((d) => d.deviceId === currentSelected)
    ) {
      audioRecorder.setSelectedDeviceId(null);
      setSelectedMicDeviceId(null);
    } else {
      setSelectedMicDeviceId(currentSelected);
    }
    const label = audioRecorder.getActiveDeviceLabel();
    if (label) setActiveMicLabel(label);
  }, []);

  const selectMicDevice = useCallback((id: string | null) => {
    const normalized = id && id.trim() ? id : null;
    setSelectedMicDeviceId(normalized);
    audioRecorder.setSelectedDeviceId(normalized);
  }, []);

  const runMicTest = useCallback(async () => {
    const res = await audioRecorder.runMicrophoneDiagnostic(1200);
    setActiveMicLabel(res.micLabel);
    setMicPermissionStatus(res.permissionStatus);
    setSelectedMicDeviceId(audioRecorder.getSelectedDeviceId());
    setLastAudioMetrics({
      peakAmplitude: res.peak,
      rmsAmplitude: res.rms,
      isSilent: res.isSilent,
      isLowLevel: res.isLowLevel,
    });
    const devs = await audioRecorder.enumerateAudioInputDevices();
    setAudioInputDevices(devs);
    return res;
  }, []);

  useEffect(() => {
    refreshAudioDevices().catch(() => {});
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.addEventListener) {
      const handleDeviceChange = () => {
        refreshAudioDevices().catch(() => {});
      };
      navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
      return () => {
        navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
      };
    }
  }, [refreshAudioDevices]);

  const setSpeechError = useCallback((err: SpeechError | null) => {
    speechErrorRef.current = err;
    setSpeechErrorState(err);
  }, []);

  const updateLiveTranscript = useCallback((val: string) => {
    liveTranscriptRef.current = val;
    setLiveTranscript(val);
    if (typeof window !== 'undefined') {
      try {
        if (val) {
          localStorage.setItem('voxrelay_paramedic_draft_transcript', val);
        } else {
          localStorage.removeItem('voxrelay_paramedic_draft_transcript');
        }
      } catch {
        // ignore storage quota errors
      }
    }
  }, []);

  const setLanguage = useCallback((lang: LanguageCode) => {
    setLanguageState(lang);
    languageRef.current = lang;
    speechManager.setLanguage(lang);
    setSpeechDiagnostics(speechManager.getDiagnostics());
  }, []);

  const setSpeechProviderType = useCallback((p: SpeechProviderType) => {
    setSpeechProviderTypeState(p);
    speechManager.setActiveProviderType(p);
    setSpeechDiagnostics(speechManager.getDiagnostics());
    setSpeechError(null);
  }, [setSpeechError]);

  const dismissSpeechError = useCallback(() => {
    setSpeechError(null);
  }, [setSpeechError]);

  const clearRecordedAudio = useCallback(() => {
    audioRecorder.clearLastCapturedAudio();
    setRecordedAudioUrl((prev) => {
      if (prev && prev.startsWith('blob:')) {
        try {
          URL.revokeObjectURL(prev);
        } catch {
          // ignore
        }
      }
      return null;
    });
    setRecordedAudioBlob(null);
    setRecordingDuration(0);
    audioStorageQueue.clearParamedicDraft().catch(() => {});
  }, []);

  // Speech Service Health & IndexedDB Queue
  const [speechServiceStatus, setSpeechServiceStatus] = useState<SpeechServiceStatus>(() =>
    speechConnectionManager.getStatus()
  );
  const [hasServerAsrCredentials, setHasServerAsrCredentials] = useState<boolean>(() =>
    speechConnectionManager.getHasServerAsrCredentials()
  );
  const [backendAsrProviders, setBackendAsrProviders] = useState<Record<string, BackendAsrProviderStatus>>(() =>
    speechConnectionManager.getBackendProviders()
  );
  const [isSpeechProcessing, setIsSpeechProcessing] = useState(false);
  const [transcriptionStage, setTranscriptionStage] = useState<TranscriptionStage>(() =>
    speechConnectionManager.getTranscriptionStage()
  );
  const [queuedAudioRecords, setQueuedAudioRecords] = useState<QueuedAudioRecord[]>([]);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => speechConnectionManager.getIsDemoMode());

  useEffect(() => {
    // Restore unsent recorded draft audio across browser refresh
    audioStorageQueue
      .getParamedicDraft()
      .then((draft) => {
        if (draft && draft.blob && draft.blob.size > 0) {
          const url = URL.createObjectURL(draft.blob);
          setRecordedAudioBlob(draft.blob);
          setRecordedAudioUrl(url);
          setRecordingDuration(draft.durationSeconds || 1);
          if (!liveTranscriptRef.current && draft.transcript) {
            updateLiveTranscript(draft.transcript);
          }
        }
      })
      .catch(() => {});

    const unsubManager = speechConnectionManager.subscribe((state) => {
      setSpeechServiceStatus(state.status);
      setHasServerAsrCredentials(state.hasServerAsrCredentials);
      setBackendAsrProviders(state.backendProviders || {});
      speechManager
        .getWisprApiProvider()
        .setBackendConfigured(
          !!(state.backendProviders?.wispr_api?.enabled && state.backendProviders?.wispr_api?.configured)
        );
      setIsSpeechProcessing(state.isProcessing);
      setTranscriptionStage(state.transcriptionStage);
      setIsDemoMode(state.isDemoMode);
    });

    const unsubQueue = audioStorageQueue.subscribe((records) => {
      // Only show standalone ASR audio records in the speech audio queue
      setQueuedAudioRecords(records.filter((r) => r.kind !== 'outbox_attachment' && r.kind !== 'paramedic_draft'));
    });

    return () => {
      unsubManager();
      unsubQueue();
    };
  }, [updateLiveTranscript]);

  const retryQueuedAudio = useCallback(async (recordId: string) => {
    const rec = await audioStorageQueue.getById(recordId);
    if (!rec) return;

    setIsSpeechProcessing(true);
    try {
      const res = await speechConnectionManager.transcribeAudio(rec.blob, rec.language, {
        recordId: rec.id,
        durationSeconds: rec.durationSeconds,
        isDemoOverride: false,
      });
      if (res.transcript) {
        updateLiveTranscript(res.transcript);
        setRecordedAudioBlob(rec.blob);
        setRecordedAudioUrl(URL.createObjectURL(rec.blob));
        setRecordingDuration(rec.durationSeconds);
        setSpeechError(null);
      }
    } catch (e: any) {
      setSpeechError({
        type: 'service-unavailable',
        message: e?.message || 'Server transcription unavailable.',
        suggestion: 'Your recording remains playable below. You can type/edit the report manually and still attach this audio.',
        originalError: e,
      });
    } finally {
      setIsSpeechProcessing(false);
    }
  }, [setSpeechError, updateLiveTranscript]);

  const discardQueuedAudio = useCallback(async (recordId: string) => {
    await audioStorageQueue.delete(recordId);
  }, []);

  const toggleDemoMode = useCallback((enabled?: boolean) => {
    setIsDemoMode((prev) => {
      const nextVal = enabled !== undefined ? enabled : !prev;
      speechConnectionManager.setDemoMode(nextVal);
      return nextVal;
    });
  }, []);

  // Hospital Cases & Active Paramedic Report
  const [allHospitalCases, setAllHospitalCases] = useState<HandoverReport[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('sanjeevani_hospital_cases');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const valid = parsed
              .filter((c) => c && typeof c === 'object' && typeof c.id === 'string')
              .map((c) => networkManager.normalizeReport(c));
            if (valid.length > 0) return valid;
          }
        }
      } catch {
        // fallback
      }
    }
    return SEED_CASES;
  });

  const [selectedCaseId, setSelectedCaseId] = useState<string>(() => {
    return allHospitalCases[0]?.id || 'AMB-KA-102';
  });

  const [activeReport, setActiveReport] = useState<HandoverReport | null>(() => {
    if (typeof window !== 'undefined') {
      try {
        const stored = localStorage.getItem('sanjeevani_active_paramedic_report');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string') {
            return networkManager.normalizeReport(parsed);
          }
        }
      } catch {
        // fallback
      }
    }
    return null;
  });

  const [hospitalBannerReply, setHospitalBannerReply] = useState<HospitalReply | null>(null);
  const [hospitalActionError, setHospitalActionError] = useState<string | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);

  const dismissHospitalActionError = useCallback(() => setHospitalActionError(null), []);
  const dismissBackendError = useCallback(() => setBackendError(null), []);

  // Network & Outbox Telemetry
  const [connectionState, setConnectionState] = useState<ConnectionState>(() => networkManager.getConnectionState());
  const [outboxItems, setOutboxItems] = useState<OutboxItem[]>(() => outboxManager.getQueue());
  const [isOffline, setIsOffline] = useState<boolean>(
    () =>
      networkManager.getConnectionState() === 'OFFLINE_SIMULATED' ||
      (typeof navigator !== 'undefined' && navigator.onLine === false)
  );

  // Hospital Audio & Readout State
  const [hospitalVoiceReadout, setHospitalVoiceReadout] = useState(false);
  const [isAlertAudioActive, setIsAlertAudioActive] = useState(false);
  const seenEventKeysRef = useRef<Set<string>>(new Set());

  const markEventSeen = useCallback((key: string): boolean => {
    const seen = seenEventKeysRef.current;
    if (seen.has(key)) return false;
    seen.add(key);
    if (seen.size > 500) {
      const first = seen.values().next().value;
      if (first) seen.delete(first);
    }
    return true;
  }, []);

  const toggleHospitalAlert = useCallback((_active: boolean) => {
    // Strict Silent Mode: never activate continuous alarm loops or oscillators.
    soundService.stopHospitalAlert();
    setIsAlertAudioActive(false);
  }, []);

  // Automatically stop hospital alarm & speech readout when leaving hospital dashboard or unmounting
  useEffect(() => {
    currentRouteRef.current = currentRoute;
    if (currentRoute !== 'hospital') {
      soundService.stopHospitalAlert();
    }
  }, [currentRoute]);

  useEffect(() => {
    return () => {
      soundService.stopHospitalAlert();
      speechService.cancel();
      speechManager.cancelListening();
    };
  }, []);

  // Guided Demo State
  const [isGuidedDemoActive, setIsGuidedDemoActive] = useState(false);
  const [guidedStep, setGuidedStep] = useState<GuidedDemoStep | null>(null);
  const demoAbortRef = useRef(false);

  // Persist hospital cases
  useEffect(() => {
    try {
      localStorage.setItem('sanjeevani_hospital_cases', JSON.stringify(allHospitalCases));
    } catch {
      // storage full
    }
  }, [allHospitalCases]);

  // Persist active paramedic report
  useEffect(() => {
    try {
      if (activeReport) {
        localStorage.setItem('sanjeevani_active_paramedic_report', JSON.stringify(activeReport));
      } else {
        localStorage.removeItem('sanjeevani_active_paramedic_report');
      }
    } catch {
      // storage full
    }
  }, [activeReport]);

  const applySyncedReportsToState = useCallback((syncedReports: HandoverReport[]) => {
    if (!syncedReports || syncedReports.length === 0) return;

    setAllHospitalCases((prev) => {
      const byId = new Map(prev.map((c) => [c.id, c]));
      for (const rep of syncedReports) {
        byId.set(rep.id, rep);
      }
      return Array.from(byId.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
    });

    setActiveReport((prev) => {
      if (!prev) return prev;
      const match = syncedReports.find(
        (r) => r.id === prev.id || (prev.clientMessageId && r.clientMessageId === prev.clientMessageId)
      );
      if (!match) return prev;
      return {
        ...prev,
        ...match,
        status: match.status || 'SENT_TO_SERVER',
        deliveredAt: match.createdAt || new Date().toISOString(),
      };
    });
  }, []);

  const flushOutbox = useCallback(async () => {
    const res = await outboxManager.flush(networkManager);
    if (res.synced > 0) {
      applySyncedReportsToState(res.syncedReports);
      soundService.playSuccessChime();
    }
  }, [applySyncedReportsToState]);

  const toggleOfflineSimulation = useCallback(
    (val: boolean) => {
      setIsOffline(val);
      networkManager.setSimulatedOffline(val, () => {
        outboxManager.flush(networkManager).then((res) => {
          if (res.synced > 0) {
            applySyncedReportsToState(res.syncedReports);
            soundService.playSuccessChime();
          }
        });
      });
      offlineQueue.setSimulatedOffline(val);
    },
    [applySyncedReportsToState]
  );

  // Network Hub & WebSocket Listener (initialized once; uses refs so route/language changes never churn WS listeners)
  useEffect(() => {
    let initialLoadDone = false;
    networkManager
      .fetchReports()
      .then((reports) => {
        if (networkManager.isStaticPagesMode()) {
          setBackendError(
            'GitHub Pages Static Mode: Browser speech, local mic recording, clinical extraction, and same-browser multi-tab sync work locally. Cross-device WebSocket sync and SQLite storage require the FastAPI backend.'
          );
        } else {
          setBackendError(null);
        }
        if (reports && reports.length > 0) {
          reports.forEach((r) => seenEventKeysRef.current.add(`REPORT_CREATED:${r.id}`));
          setAllHospitalCases((prev) => {
            const serverIds = new Set(reports.map((r) => r.id));
            const uniqueLocal = prev.filter((c) => !serverIds.has(c.id));
            return [...reports, ...uniqueLocal];
          });
          // Reconcile activeReport with latest server state (e.g. hospital ack/replies/audio after page refresh)
          setActiveReport((prev) => {
            if (!prev) return prev;
            const match = reports.find(
              (r) => r.id === prev.id || (prev.clientMessageId && r.clientMessageId === prev.clientMessageId)
            );
            if (!match) return prev;
            return { ...prev, ...match };
          });
          setSelectedCaseId((curr) => (!curr || curr === 'AMB-KA-102' ? reports[0].id : curr));
        }
        initialLoadDone = true;
      })
      .catch((err) => {
        initialLoadDone = true;
        console.warn('[VOXRELAY] Initial case fetch error:', err);
        if (networkManager.getConnectionState() !== 'OFFLINE_SIMULATED') {
          setBackendError(
            'Unable to reach VOXRELAY backend at port 8000. Running in local offline-capable mode until backend is started.'
          );
        }
      });

    networkManager.connect(currentRouteRef.current === 'hospital' ? 'hospital' : 'ambulance');

    const handleBrowserOnline = () => {
      if (networkManager.getConnectionState() !== 'OFFLINE_SIMULATED') {
        setIsOffline(false);
        outboxManager.flush(networkManager).then((res) => {
          if (res.synced > 0) {
            applySyncedReportsToState(res.syncedReports);
          }
        });
      }
    };
    const handleBrowserOffline = () => {
      setIsOffline(true);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleBrowserOnline);
      window.addEventListener('offline', handleBrowserOffline);
    }

    const unsubState = networkManager.onConnectionChange((state) => {
      setConnectionState(state);
      setIsOffline(state === 'OFFLINE_SIMULATED' || (typeof navigator !== 'undefined' && navigator.onLine === false));
      if (state === 'CONNECTED') {
        setBackendError(null);
        outboxManager.flush(networkManager).then((res) => {
          if (res.synced > 0) {
            applySyncedReportsToState(res.syncedReports);
            soundService.playSuccessChime();
          }
        });
      }
    });

    const unsubOutbox = outboxManager.subscribe((items) => {
      setOutboxItems(items);
    });

    const unsubNetworkEvents = networkManager.subscribe((event) => {
      switch (event.type) {
        case 'REPORT_CREATED': {
          const report: HandoverReport = event.payload;
          const isNewEvent = markEventSeen(`REPORT_CREATED:${report.id}`);
          setAllHospitalCases((prev) => {
            const exists = prev.some((c) => c.id === report.id);
            if (exists) {
              return prev.map((c) => (c.id === report.id ? report : c));
            }
            if (isNewEvent && initialLoadDone && currentRouteRef.current === 'hospital') {
              soundService.playHospitalAlert(false);
            }
            return [report, ...prev];
          });
          setSelectedCaseId((curr) => (isNewEvent || !curr || curr === 'AMB-KA-102' ? report.id : curr));
          break;
        }

        case 'REPORT_DELIVERY_RECEIPT': {
          const { reportId, status, report } = event.payload;
          setActiveReport((prev) => {
            if (prev && (prev.id === reportId || prev.clientMessageId === event.payload.clientMessageId)) {
              return {
                ...prev,
                ...(report || {}),
                status: (status as any) || 'RECEIVED_BY_HOSPITAL',
                deliveredAt: prev.deliveredAt || new Date().toISOString(),
              };
            }
            return prev;
          });
          break;
        }

        case 'REPORT_ACKNOWLEDGED': {
          const { reportId, acknowledgedAt, acknowledgedBy, report } = event.payload;
          const isNewAck = markEventSeen(`REPORT_ACK:${reportId}`);
          setAllHospitalCases((prev) =>
            prev.map((c) =>
              c.id === reportId
                ? { ...c, ...(report || {}), status: 'ACKNOWLEDGED', acknowledgedAt, acknowledgedBy }
                : c
            )
          );
          setActiveReport((prev) => {
            if (prev && prev.id === reportId) {
              if (isNewAck) soundService.playSuccessChime();
              return {
                ...prev,
                ...(report || {}),
                status: 'ACKNOWLEDGED',
                acknowledgedAt,
                acknowledgedBy,
              };
            }
            return prev;
          });
          break;
        }

        case 'HOSPITAL_DIRECTIVE': {
          const reply: HospitalReply = event.payload;
          const isNewDirective = markEventSeen(`HOSPITAL_DIRECTIVE:${reply.id}`);
          setAllHospitalCases((prev) =>
            prev.map((c) => {
              if (c.id === reply.reportId) {
                const existing = (c.hospitalReplies || []).some((r) => r.id === reply.id);
                if (existing) return c;
                return {
                  ...c,
                  hospitalReplies: [...(c.hospitalReplies || []), reply],
                };
              }
              return c;
            })
          );
          if (isNewDirective && currentRouteRef.current !== 'hospital') {
            setHospitalBannerReply(reply);
          }
          break;
        }

        case 'PARAMEDIC_UPDATE': {
          const update = event.payload;
          markEventSeen(`PARAMEDIC_UPDATE:${update.id}`);
          setAllHospitalCases((prev) =>
            prev.map((c) => {
              if (c.id === update.reportId) {
                const exists = (c.updatesList || []).some((u) => u.id === update.id);
                if (exists) return c;
                let nextData = c.data;
                let nextFields = c.fields;
                try {
                  const delta = clinicalParser.parseTranscript(update.text, c.data, { previousFields: c.fields });
                  nextData = delta.data;
                  nextFields = delta.fields;
                } catch {
                  // preserve existing structured data if delta parse fails
                }
                return {
                  ...c,
                  updatedAt: update.timestamp,
                  updatesList: [...(c.updatesList || []), update],
                  data: nextData,
                  fields: nextFields,
                };
              }
              return c;
            })
          );
          break;
        }

        case 'TRANSCRIPT_UPDATED': {
          const { reportId, editedTranscript, report } = event.payload || {};
          if (!reportId) break;
          setAllHospitalCases((prev) =>
            prev.map((c) =>
              c.id === reportId
                ? {
                    ...c,
                    ...(report || {}),
                    editedTranscript: editedTranscript ?? report?.editedTranscript ?? c.editedTranscript,
                    isTranscriptEdited: true,
                  }
                : c
            )
          );
          setActiveReport((prev) =>
            prev && prev.id === reportId
              ? {
                  ...prev,
                  ...(report || {}),
                  editedTranscript: editedTranscript ?? report?.editedTranscript ?? prev.editedTranscript,
                  isTranscriptEdited: true,
                }
              : prev
          );
          break;
        }

        case 'AUDIO_ATTACHED': {
          const { reportId, audioUrl, durationSeconds } = event.payload;
          const resolvedUrl = audioUrl ? `${networkManager.getApiBaseUrl()}${audioUrl}` : undefined;
          setAllHospitalCases((prev) =>
            prev.map((c) =>
              c.id === reportId
                ? { ...c, audioUrl: resolvedUrl, audioDurationSeconds: durationSeconds ?? c.audioDurationSeconds }
                : c
            )
          );
          setActiveReport((prev) =>
            prev && prev.id === reportId
              ? { ...prev, audioUrl: resolvedUrl || prev.audioUrl, audioDurationSeconds: durationSeconds ?? prev.audioDurationSeconds }
              : prev
          );
          break;
        }
      }
    });

    return () => {
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleBrowserOnline);
        window.removeEventListener('offline', handleBrowserOffline);
      }
      unsubState();
      unsubOutbox();
      unsubNetworkEvents();
    };
  }, [applySyncedReportsToState, markEventSeen]);

  // Same-browser tab BroadcastChannel fallback (deduplicated against WebSocket event IDs)
  useEffect(() => {
    const unsubscribe = realtimeSync.subscribe((msg: SyncMessage) => {
      switch (msg.type) {
        case 'REPORT_CREATED': {
          const report: HandoverReport = msg.payload;
          const isNew = markEventSeen(`REPORT_CREATED:${report.id}`);
          setAllHospitalCases((prev) => {
            if (prev.some((c) => c.id === report.id)) return prev;
            if (isNew && currentRouteRef.current === 'hospital') {
              soundService.playHospitalAlert(false);
            }
            return [report, ...prev];
          });
          break;
        }

        case 'PARAMEDIC_UPDATE': {
          const { reportId, updateEntry, updatedData, updatedFields } = msg.payload;
          markEventSeen(`PARAMEDIC_UPDATE:${updateEntry.id}`);
          setAllHospitalCases((prev) =>
            prev.map((c) => {
              if (c.id === reportId) {
                const exists = (c.updatesList || []).some((u) => u.id === updateEntry.id);
                return {
                  ...c,
                  updatedAt: updateEntry.timestamp,
                  updatesList: exists ? c.updatesList : [...c.updatesList, updateEntry],
                  data: updatedData || c.data,
                  fields: updatedFields || c.fields,
                };
              }
              return c;
            })
          );
          break;
        }

        case 'HOSPITAL_ACKNOWLEDGE': {
          const { reportId, acknowledgedAt, acknowledgedBy } = msg.payload;
          const isNewAck = markEventSeen(`REPORT_ACK:${reportId}`);
          setAllHospitalCases((prev) =>
            prev.map((c) => (c.id === reportId ? { ...c, status: 'ACKNOWLEDGED', acknowledgedAt, acknowledgedBy } : c))
          );
          setActiveReport((prev) => {
            if (prev && prev.id === reportId) {
              if (isNewAck) soundService.playSuccessChime();
              return { ...prev, status: 'ACKNOWLEDGED', acknowledgedAt, acknowledgedBy };
            }
            return prev;
          });
          break;
        }

        case 'HOSPITAL_QUICK_REPLY': {
          const reply: HospitalReply = msg.payload;
          const isNewReply = markEventSeen(`HOSPITAL_DIRECTIVE:${reply.id}`);
          setAllHospitalCases((prev) =>
            prev.map((c) => {
              if (c.id === reply.reportId) {
                const exists = (c.hospitalReplies || []).some((r) => r.id === reply.id);
                if (exists) return c;
                return { ...c, hospitalReplies: [...c.hospitalReplies, reply] };
              }
              return c;
            })
          );
          if (isNewReply && currentRouteRef.current !== 'hospital') {
            setHospitalBannerReply(reply);
            soundService.playSuccessChime();
          }
          break;
        }

        case 'RESET_STATE': {
          seenEventKeysRef.current.clear();
          soundService.stopHospitalAlert();
          speechService.cancel();
          setIsAlertAudioActive(false);
          setAllHospitalCases(SEED_CASES);
          setActiveReport(null);
          setHospitalBannerReply(null);
          outboxManager.clear();
          offlineQueue.clearQueue();
          break;
        }
      }
    });

    return () => unsubscribe();
  }, [markEventSeen]);

  // Core Emergency Reporting Action
  const sendEmergencyReport = useCallback(
    async (
      rawReportText: string,
      options?: {
        simulateFailure?: boolean;
        audioUrl?: string;
        audioDurationSeconds?: number;
        isTranscriptEdited?: boolean;
        overrideFields?: ExtractedReportFields;
        overrideData?: ExtractedClinicalData;
        overrideSourceMappings?: SourceMappings;
      }
    ): Promise<HandoverReport> => {
      const cleanText = rawReportText.trim();
      const reportId = 'AMB-KA-04-' + Math.floor(100 + Math.random() * 900);
      const nowIso = new Date().toISOString();
      const clientMessageId =
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 9);

      let parsedData: ExtractedClinicalData = options?.overrideData || {
        age: null,
        gender: null,
        incident_type: null,
        consciousness: null,
        injury_condition: null,
        vitals: { bp: null, pulse: null, spo2: null, respiratory_rate: null },
        interventions: null,
        eta_minutes: null,
      };

      let parsedFields: ExtractedReportFields = options?.overrideFields || clinicalParser.createDefaultFields();
      let sourceMappings: SourceMappings = options?.overrideSourceMappings || {};
      let priority: CasePriority = 'URGENT';
      let priorityReason = 'Rule-based flag: Acute emergency transport in progress';
      let preparations = clinicalParser.generateSuggestedPreparations(parsedData);

      try {
        if (!options?.overrideFields) {
          const parseResult = clinicalParser.parseTranscript(cleanText, null, {
            simulateFailure: options?.simulateFailure,
          });
          parsedData = parseResult.data;
          parsedFields = parseResult.fields;
          sourceMappings = parseResult.sourceMappings;
        } else if (!options?.overrideSourceMappings) {
          const parseResult = clinicalParser.parseTranscript(cleanText, null, {
            simulateFailure: options?.simulateFailure,
          });
          sourceMappings = parseResult.sourceMappings;
        }
        const prioEval = clinicalParser.evaluatePriority(parsedData);
        priority = prioEval.priority;
        priorityReason = prioEval.reason;
        preparations = clinicalParser.generateSuggestedPreparations(parsedData);
      } catch (err) {
        console.warn('Background extraction encountered error, continuing transmission of original report:', err);
        priorityReason = 'Parser exception bypassed: Raw emergency transcript preserved';
      }

      const audioDuration = options?.audioDurationSeconds || recordingDuration || undefined;
      const browserOffline = isOffline || (typeof navigator !== 'undefined' && navigator.onLine === false);

      const newReport: HandoverReport = {
        id: reportId,
        clientMessageId,
        ambulanceId: 'AMB-KA-04-108 (Rapid Life Support)',
        paramedicName: 'Suresh N. (Senior Paramedic)',
        hospitalDestination: 'City Trauma Center (Apex Level 1)',
        createdAt: nowIso,
        updatedAt: nowIso,
        status: browserOffline ? 'QUEUED' : 'SENDING',
        priority,
        priorityReason,
        originalReport: cleanText,
        updatesList: [],
        audioUrl: options?.audioUrl || recordedAudioUrl || undefined,
        audioDurationSeconds: audioDuration,
        speechLanguage: language,
        speechProvider: speechProviderType,
        isTranscriptEdited: options?.isTranscriptEdited || false,
        fields: parsedFields,
        data: parsedData,
        sourceMappings,
        flags: {
          missing_fields: Object.keys(parsedFields).filter((k) => (parsedFields as any)[k].state === 'missing'),
          unclear_fields: Object.keys(parsedFields).filter((k) => (parsedFields as any)[k].state === 'unverified'),
        },
        vitalsTrend: [
          {
            timestamp: nowIso,
            epochMs: Date.now(),
            bp: parsedData.vitals.bp,
            pulse: parsedData.vitals.pulse,
            spo2: parsedData.vitals.spo2,
            label: 'Initial Scene Vitals',
          },
        ],
        preparations,
        fullTranscript: cleanText,
        transcriptsList: [
          {
            id: 't_init',
            text: cleanText,
            timestamp: nowIso,
            language,
            isFollowUp: false,
          },
        ],
        hospitalReplies: [],
        auditLog: [
          {
            id: 'aud_init',
            timestamp: nowIso,
            epochMs: Date.now(),
            actor: 'PARAMEDIC',
            action: 'REPORT_CREATED',
            details: browserOffline
              ? 'Offline: report and audio queued safely for auto-sync.'
              : 'Transmitting original report to hospital server.',
            rawTranscriptSnippet: cleanText,
          },
        ],
        transmittedAt: nowIso,
        // Never mark deliveredAt before backend confirms receipt!
        deliveredAt: undefined,
      };

      if (browserOffline) {
        const outboxItem = outboxManager.enqueue(newReport, recordedAudioBlob);
        const queuedReport: HandoverReport = {
          ...newReport,
          clientMessageId: outboxItem.clientMessageId,
          status: 'QUEUED',
        };
        setActiveReport(queuedReport);
        soundService.playAlertBeep();
        return queuedReport;
      }

      if (networkManager.isStaticPagesMode()) {
        const confirmedAtIso = new Date().toISOString();
        const staticReport: HandoverReport = {
          ...newReport,
          status: 'RECEIVED_BY_HOSPITAL',
          sentToServerAt: confirmedAtIso,
          deliveredAt: confirmedAtIso,
        };
        setActiveReport(staticReport);
        setAllHospitalCases((prev) => [staticReport, ...prev.filter((c) => c.id !== staticReport.id)]);
        setSelectedCaseId(staticReport.id);
        realtimeSync.broadcast('REPORT_CREATED', staticReport);
        return staticReport;
      }

      // Show SENDING until server confirms
      setActiveReport(newReport);

      try {
        const submitRes = await networkManager.submitReport(newReport, recordedAudioBlob);
        const serverReport = submitRes.report || newReport;
        const deliveryStatus = (submitRes.deliveryState as any) || 'SENT_TO_SERVER';
        const confirmedAtIso = new Date().toISOString();

        const finalizedReport: HandoverReport = {
          ...newReport,
          ...serverReport,
          id: serverReport.id || newReport.id,
          clientMessageId,
          sourceMappings:
            serverReport.sourceMappings && Object.keys(serverReport.sourceMappings).length > 0
              ? serverReport.sourceMappings
              : newReport.sourceMappings,
          status: deliveryStatus,
          sentToServerAt: confirmedAtIso,
          deliveredAt: confirmedAtIso,
          audioUploadError: submitRes.audioUploadError,
        };

        setActiveReport(finalizedReport);
        setAllHospitalCases((prev) => [finalizedReport, ...prev.filter((c) => c.id !== finalizedReport.id)]);
        setSelectedCaseId(finalizedReport.id);
        realtimeSync.broadcast('REPORT_CREATED', finalizedReport);
        soundService.playSendWhoosh();
        return finalizedReport;
      } catch (networkErr) {
        console.warn('[VOXRELAY] Network submission failed, enqueuing to durable outbox:', networkErr);
        const outboxItem = outboxManager.enqueue(newReport, recordedAudioBlob);
        const queuedReport: HandoverReport = {
          ...newReport,
          clientMessageId: outboxItem.clientMessageId,
          status: 'QUEUED',
        };
        setActiveReport(queuedReport);
        soundService.playAlertBeep();
        return queuedReport;
      }
    },
    [isOffline, language, recordedAudioUrl, recordedAudioBlob, recordingDuration, speechProviderType]
  );

  // Subsequent Updates (preserves previously confirmed/corrected fields!)
  const sendParamedicFollowUp = useCallback(
    async (
      text: string,
      category: 'vitals' | 'treatment' | 'condition' | 'eta' | 'general' = 'general'
    ) => {
      const cleanText = text.trim();
      if (!cleanText || !activeReport) return;

      const nowIso = new Date().toISOString();
      const updateEntry = {
        id: 'upd_' + Date.now(),
        text: cleanText,
        timestamp: nowIso,
        language,
        category,
      };

      let updatedData = activeReport.data;
      let updatedFields = activeReport.fields;

      try {
        const delta = clinicalParser.parseTranscript(cleanText, activeReport.data, {
          previousFields: activeReport.fields,
        });
        updatedData = delta.data;
        updatedFields = delta.fields;
      } catch (e) {
        console.warn('Delta parser error, updating transcript only:', e);
      }

      const updatedReport: HandoverReport = {
        ...activeReport,
        updatedAt: nowIso,
        originalReport: `${activeReport.originalReport}\n\n[UPDATE ${new Date().toLocaleTimeString()}]: ${cleanText}`,
        updatesList: [...(activeReport.updatesList || []), updateEntry],
        data: updatedData,
        fields: updatedFields,
        fullTranscript: `${activeReport.fullTranscript} | Follow-up: ${cleanText}`,
      };

      setActiveReport(updatedReport);
      setAllHospitalCases((prev) => prev.map((c) => (c.id === activeReport.id ? updatedReport : c)));

      realtimeSync.broadcast('PARAMEDIC_UPDATE', {
        reportId: activeReport.id,
        updateEntry,
        updatedData,
        updatedFields,
      });

      try {
        if (!isOffline) {
          await networkManager.sendParamedicFollowUp(activeReport.id, cleanText, category);
        }
      } catch (err) {
        console.warn('[VOXRELAY] Paramedic follow-up network error:', err);
      }

      soundService.playSendWhoosh();
    },
    [activeReport, language, isOffline]
  );

  // Hospital Actions — Confirm backend receipt before finalizing UI state
  const acknowledgeReport = useCallback(
    async (reportId?: string): Promise<boolean> => {
      const targetId = reportId || selectedCaseId || activeReport?.id;
      if (!targetId) return false;
      const existingCase = allHospitalCases.find((c) => c.id === targetId);
      if (existingCase?.status === 'ACKNOWLEDGED') {
        return true;
      }
      setHospitalActionError(null);
      soundService.stopHospitalAlert();
      setIsAlertAudioActive(false);

      try {
        if (!isOffline) {
          if (networkManager.isStaticPagesMode()) {
            const localAckAt = new Date().toISOString();
            setAllHospitalCases((prev) =>
              prev.map((c) =>
                c.id === targetId
                  ? { ...c, status: 'ACKNOWLEDGED', acknowledgedAt: localAckAt, acknowledgedBy: 'Apex ER Team' }
                  : c
              )
            );
            if (activeReport?.id === targetId) {
              setActiveReport((prev) =>
                prev ? { ...prev, status: 'ACKNOWLEDGED', acknowledgedAt: localAckAt, acknowledgedBy: 'Apex ER Team' } : null
              );
            }
            realtimeSync.broadcast('HOSPITAL_ACKNOWLEDGE', {
              reportId: targetId,
              acknowledgedAt: localAckAt,
              acknowledgedBy: 'Apex ER Team',
            });
            return true;
          }
          const res = await networkManager.acknowledgeReport(targetId, 'Apex ER Team');
          const serverAckAt = res?.report?.acknowledgedAt || new Date().toISOString();
          setAllHospitalCases((prev) =>
            prev.map((c) =>
              c.id === targetId
                ? { ...c, ...(res?.report || {}), status: 'ACKNOWLEDGED', acknowledgedAt: serverAckAt, acknowledgedBy: 'Apex ER Team' }
                : c
            )
          );
          if (activeReport?.id === targetId) {
            setActiveReport((prev) =>
              prev ? { ...prev, status: 'ACKNOWLEDGED', acknowledgedAt: serverAckAt, acknowledgedBy: 'Apex ER Team' } : null
            );
          }
          realtimeSync.broadcast('HOSPITAL_ACKNOWLEDGE', {
            reportId: targetId,
            acknowledgedAt: serverAckAt,
            acknowledgedBy: 'Apex ER Team',
          });
          soundService.playSuccessChime();
          return true;
        }
        setHospitalActionError('Cannot acknowledge while offline. Reconnect to confirm receipt with the ambulance.');
        return false;
      } catch (err: any) {
        setHospitalActionError(err?.message || 'Failed to acknowledge report on server.');
        return false;
      }
    },
    [selectedCaseId, activeReport, isOffline, allHospitalCases]
  );

  const updateCaseTranscript = useCallback(
    async (reportId: string, transcript: string): Promise<boolean> => {
      const clean = transcript.trim();
      if (!reportId || !clean) return false;
      setHospitalActionError(null);

      try {
        if (isOffline) {
          setHospitalActionError('Cannot save transcript edit while offline.');
          return false;
        }
        const res = await networkManager.updateReportTranscript(reportId, clean, 'Hospital Staff');
        const updatedReport: HandoverReport | undefined = res?.report;
        setAllHospitalCases((prev) =>
          prev.map((c) =>
            c.id === reportId
              ? {
                  ...c,
                  ...(updatedReport || {}),
                  editedTranscript: clean,
                  isTranscriptEdited: true,
                }
              : c
          )
        );
        if (activeReport?.id === reportId) {
          setActiveReport((prev) =>
            prev
              ? {
                  ...prev,
                  ...(updatedReport || {}),
                  editedTranscript: clean,
                  isTranscriptEdited: true,
                }
              : null
          );
        }
        return true;
      } catch (err: any) {
        setHospitalActionError(err?.message || 'Failed to save transcript correction.');
        return false;
      }
    },
    [activeReport, isOffline]
  );

  const sendHospitalQuickReply = useCallback(
    async (
      message: string,
      category: 'trauma_bay' | 'specialist' | 'blood_bank' | 'general' | 'voice_reply' = 'general',
      reportId?: string
    ): Promise<boolean> => {
      const targetId = reportId || selectedCaseId || activeReport?.id;
      if (!targetId || !message.trim()) return false;
      setHospitalActionError(null);

      try {
        if (isOffline) {
          setHospitalActionError('Cannot send hospital directive while offline.');
          return false;
        }

        if (networkManager.isStaticPagesMode()) {
          const localReply: HospitalReply = {
            id: 'rep_' + Date.now(),
            reportId: targetId,
            timestamp: new Date().toISOString(),
            message: message.trim(),
            category,
            acknowledgedBy: 'Apex Trauma Bay Lead',
          };
          setAllHospitalCases((prev) =>
            prev.map((c) => {
              if (c.id === targetId) {
                const exists = (c.hospitalReplies || []).some((r) => r.id === localReply.id);
                if (exists) return c;
                return { ...c, hospitalReplies: [...(c.hospitalReplies || []), localReply] };
              }
              return c;
            })
          );
          if (activeReport?.id === targetId && currentRoute !== 'hospital') {
            setHospitalBannerReply(localReply);
          }
          realtimeSync.broadcast('HOSPITAL_QUICK_REPLY', localReply);
          return true;
        }

        const res = await networkManager.sendHospitalReply(targetId, message.trim(), category, 'Apex Trauma Bay Lead');
        const reply: HospitalReply = res?.reply || {
          id: 'rep_' + Date.now(),
          reportId: targetId,
          timestamp: new Date().toISOString(),
          message: message.trim(),
          category,
          acknowledgedBy: 'Apex Trauma Bay Lead',
        };

        setAllHospitalCases((prev) =>
          prev.map((c) => {
            if (c.id === targetId) {
              const exists = (c.hospitalReplies || []).some((r) => r.id === reply.id);
              if (exists) return c;
              return { ...c, hospitalReplies: [...(c.hospitalReplies || []), reply] };
            }
            return c;
          })
        );

        if (activeReport?.id === targetId && currentRoute !== 'hospital') {
          setHospitalBannerReply(reply);
        }

        realtimeSync.broadcast('HOSPITAL_QUICK_REPLY', reply);
        soundService.playSendWhoosh();
        return true;
      } catch (err: any) {
        setHospitalActionError(err?.message || 'Failed to deliver hospital directive.');
        return false;
      }
    },
    [selectedCaseId, activeReport, isOffline, currentRoute]
  );

  const togglePreparationItem = useCallback((caseId: string, prepId: string) => {
    setAllHospitalCases((prev) =>
      prev.map((c) => {
        if (c.id === caseId) {
          return {
            ...c,
            preparations: c.preparations.map((p) => (p.id === prepId ? { ...p, assigned: !p.assigned } : p)),
          };
        }
        return c;
      })
    );
  }, []);

  const copySbarSummary = useCallback((report: HandoverReport): string => {
    const sbar = `[SANJEEVANI-108 EMERGENCY HANDOVER]
AMBULANCE: ${report.ambulanceId} -> ${report.hospitalDestination}
LANGUAGE: ${report.speechLanguage || 'Unknown'} | DURATION: ${report.audioDurationSeconds ? `${report.audioDurationSeconds}s` : 'N/A'}
TIME: ${new Date(report.createdAt).toLocaleTimeString()} | ETA: ${report.fields.etaMinutes.value ? `${report.fields.etaMinutes.value} mins` : 'Unspecified'}

ORIGINAL REPORT:
"${report.originalReport}"

STRUCTURED VITALS:
- BP: ${report.fields.bp.value || (report.fields.bp.state === 'unverified' ? 'UNVERIFIED' : 'Not recorded')}
- Pulse: ${report.fields.pulse.value ? `${report.fields.pulse.value} bpm` : (report.fields.pulse.state === 'unverified' ? 'UNVERIFIED' : 'Not recorded')}
- SpO2: ${report.fields.spo2.value ? `${report.fields.spo2.value}%` : (report.fields.spo2.state === 'unverified' ? 'UNVERIFIED' : 'Not recorded')}
- Respiratory Rate: ${report.fields.respiratoryRate?.value ? `${report.fields.respiratoryRate.value}/min` : (report.fields.respiratoryRate?.state === 'unverified' ? 'UNVERIFIED' : 'Not recorded')}
- Interventions: ${report.fields.interventions.value || 'None reported'}

STATUS: ${report.status} (${report.priority})`;

    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(sbar).catch(() => { });
    }
    return sbar;
  }, []);

  const dismissHospitalBanner = useCallback(() => {
    setHospitalBannerReply(null);
  }, []);

  const startNewCase = useCallback(() => {
    setActiveReport(null);
    setHospitalBannerReply(null);
    updateLiveTranscript('');
    clearRecordedAudio();
    setSpeechError(null);
    speechConnectionManager.resetTranscriptionStage();
  }, [clearRecordedAudio, setSpeechError, updateLiveTranscript]);

  // Voice Input Helpers
  const durationTrackerRef = useRef<number | null>(null);

  const startVoiceInput = useCallback(async () => {
    if (speechManager.getIsListening()) return;

    // Ensure strict silence before opening the microphone: halt any manual playback/TTS.
    window.dispatchEvent(new CustomEvent('voxrelay-stop-all-playback', { detail: null }));
    soundService.stopHospitalAlert();
    speechService.cancel();

    updateLiveTranscript('');
    setSpeechError(null);
    speechConnectionManager.resetTranscriptionStage();
    setRecordingDuration(0);

    const activeLanguage = languageRef.current || language;
    const started = await speechManager.startListening(
      {
        language: activeLanguage,
        enableTanglishPostProcessing: true,
      },
      {
        onStart: () => {
          setIsListening(true);
        },
        onInterimResult: (_chunk, fullCombined) => {
          updateLiveTranscript(fullCombined);
        },
        onFinalResult: (transcript) => {
          updateLiveTranscript(transcript);
        },
        onVolumeChange: (vol) => {
          setMicVolume(vol);
        },
        onError: (err) => {
          if (err.type === 'not-allowed') {
            setIsListening(false);
          }
          setSpeechError(err);
        },
        onDiagnosticsUpdate: (diag) => {
          setSpeechDiagnostics(diag);
        },
        onEnd: () => {
          setIsListening(false);
          const audio = speechManager.getLatestAudio();
          if (audio.url) {
            setRecordedAudioUrl(audio.url);
            setRecordedAudioBlob(audio.blob);
            setRecordingDuration(audio.duration);
          }
        },
      }
    );

    if (!started) {
      setIsListening(false);
      return;
    }

    clearRecordedAudio();
    const activeLabel = audioRecorder.getActiveDeviceLabel();
    if (activeLabel) {
      setActiveMicLabel(activeLabel);
    }
    setSelectedMicDeviceId(audioRecorder.getSelectedDeviceId());
    setIsListening(true);

    if (durationTrackerRef.current !== null) {
      clearInterval(durationTrackerRef.current);
    }
    durationTrackerRef.current = window.setInterval(() => {
      if (speechManager.getIsListening()) {
        setRecordingDuration(audioRecorder.getDurationSeconds());
      } else if (durationTrackerRef.current !== null) {
        clearInterval(durationTrackerRef.current);
        durationTrackerRef.current = null;
      }
    }, 400);
  }, [language, clearRecordedAudio, setSpeechError, updateLiveTranscript]);

  const stopVoiceInput = useCallback(async () => {
    if (durationTrackerRef.current !== null) {
      clearInterval(durationTrackerRef.current);
      durationTrackerRef.current = null;
    }
    soundService.playMicRelease();
    const audio = await speechManager.stopListening();
    setIsListening(false);
    setMicVolume(0);
    const latestDiag = speechManager.getDiagnostics();
    setSpeechDiagnostics(latestDiag);

    if (audio.emptyRecording) {
      setSpeechError({
        type: 'no-speech',
        failureCategory: 'mic_failure',
        errorCode: 'empty-audio-blob',
        message: 'Recorded audio was empty (0 bytes).',
        suggestion: 'Please check that your microphone is unmuted and speak again, or type the handover below.',
      });
      return;
    }

    if (audio.url && audio.blob) {
      setRecordedAudioUrl(audio.url);
      setRecordedAudioBlob(audio.blob);
      setRecordingDuration(audio.duration);

      const capturedInfo = audioRecorder.getLastCapturedAudio();
      const currentText = liveTranscriptRef.current.trim();
      const capturedMicLabel = capturedInfo?.micLabel || audioRecorder.getActiveDeviceLabel();
      if (capturedMicLabel) {
        setActiveMicLabel(capturedMicLabel);
      }
      setSelectedMicDeviceId(audioRecorder.getSelectedDeviceId());
      if (capturedInfo) {
        setLastAudioMetrics({
          peakAmplitude: capturedInfo.peakAmplitude ?? 0,
          rmsAmplitude: capturedInfo.rmsAmplitude ?? 0,
          isSilent: !!capturedInfo.isSilent,
          isLowLevel: !!capturedInfo.isLowLevel,
        });
      }
      refreshAudioDevices().catch(() => {});

      const activeLanguage = languageRef.current || language;
      // Always persist the captured WAV draft in IndexedDB so it survives navigation and page refresh
      audioStorageQueue
        .saveParamedicDraft(audio.blob, audio.duration, activeLanguage, currentText)
        .catch(() => {});

      if (capturedInfo?.isSilent && speechProviderType !== 'wispr_api') {
        const micName = capturedMicLabel || activeMicLabel || 'selected microphone';
        setSpeechError({
          type: 'no-speech',
          failureCategory: 'mic_failure',
          errorCode: 'digital-silence',
          message: `Microphone "${micName}" recorded pure digital silence (peak=${(capturedInfo.peakAmplitude ?? 0).toFixed(4)}).`,
          suggestion:
            'Check your system/browser mic mute or privacy settings, or pick a different microphone in Diagnostics below.',
        });
      }

      // Paid OpenAI Whisper / Server ASR is strictly optional — NEVER run it automatically in free Web Speech mode or Demo Mode
      const shouldTryServerAsr =
        speechProviderType === 'whisper_bhashini' &&
        hasServerAsrCredentials &&
        !capturedInfo?.isSilent;

      if (shouldTryServerAsr) {
        setIsSpeechProcessing(true);
        try {
          const res = await speechConnectionManager.transcribeAudio(audio.blob, activeLanguage, {
            durationSeconds: audio.duration,
            isDemoOverride: false,
            provider: speechProviderType,
          });
          if (res.transcript) {
            updateLiveTranscript(res.transcript);
            audioStorageQueue
              .saveParamedicDraft(audio.blob, audio.duration, activeLanguage, res.transcript)
              .catch(() => {});
            setSpeechError(null);
          } else {
            setSpeechError({
              type: 'no-speech',
              failureCategory: 'no_speech_recognized',
              errorCode: 'whisper-empty-transcript',
              message: 'Optional server ASR processed the WAV recording but detected no spoken words.',
              suggestion: 'Play back the WAV recording below to verify audio, switch to Web Speech (Free), or type manually.',
            });
          }
        } catch (err: any) {
          setSpeechError({
            type: 'service-unavailable',
            failureCategory: 'network_or_service_failure',
            errorCode: 'server-asr-unavailable',
            message: 'WAV audio recorded and preserved. Optional server transcription did not succeed.',
            suggestion:
              err?.message ||
              'Switch to Web Speech (Free) or play back your recording below and type/edit manually.',
            originalError: err,
          });
        } finally {
          setIsSpeechProcessing(false);
        }
      } else if (!currentText) {
        // Persist audio safely in IndexedDB queue as backup without fabricating any fake transcript!
        audioStorageQueue
          .enqueue(audio.blob, audio.duration, activeLanguage)
          .catch(() => {});

        // Preserve any specific error raised during listening (not-allowed, network, language-not-supported, audio-capture)
        if (!speechErrorRef.current && !capturedInfo?.isSilent) {
          if (speechProviderType === 'wispr_api') {
            setSpeechError({
              type: 'service-unavailable',
              failureCategory: 'network_or_service_failure',
              errorCode: 'wispr-unconfigured',
              message: 'Official Wispr Voice Interface API is disabled (awaiting developer access & backend credentials).',
              suggestion:
                'Your WAV audio was captured and is playable below. Switch to Web Speech, or type/correct the transcript manually.',
            });
          } else if (speechProviderType === 'whisper_bhashini') {
            setSpeechError({
              type: 'service-unavailable',
              failureCategory: 'network_or_service_failure',
              errorCode: 'server-asr-unconfigured',
              message: 'Optional OpenAI Whisper server ASR is not configured on the backend.',
              suggestion:
                'Your WAV audio was captured and is playable below. Switch to Web Speech (Free) or type manually.',
            });
          } else {
            const initFailed = !latestDiag.recognitionStarted || !latestDiag.audioStarted;
            setSpeechError({
              type: 'no-speech',
              failureCategory: initFailed ? 'recognition_init_failure' : 'no_speech_recognized',
              errorCode: latestDiag.exactErrorCode || (initFailed ? 'no-audio-start' : 'no-speech'),
              message: initFailed
                ? `Voice audio was captured, but browser speech recognition failed to initialize (${latestDiag.exactErrorCode || 'onaudiostart did not fire'}).`
                : `Voice audio was captured (${audio.duration.toFixed(1)}s WAV), and browser recognition ran for ${activeLanguage}, but returned no recognized text.`,
              suggestion:
                'Browser Web Speech requires internet access and Chrome/Edge support for the selected language. Play back your WAV recording below or type manually.',
            });
          }
        }
      }
    }
  }, [language, hasServerAsrCredentials, speechProviderType, activeMicLabel, refreshAudioDevices, setSpeechError, updateLiveTranscript]);

  const loadDemoReport = useCallback(
    (customText?: string) => {
      const demoPhrase =
        customText ||
        '45 வயது ஆண் நோயாளி. ரோடு ஆக்சிடென்ட். BP 80/50. பல்ஸ் 110. இன்னும் 8 நிமிடத்தில் மருத்துவமனைக்கு வருகிறோம்.';
      void sendEmergencyReport(demoPhrase);
    },
    [sendEmergencyReport]
  );

  const runGuidedDemo = useCallback(async () => {
    setIsGuidedDemoActive(true);
    demoAbortRef.current = false;

    const sleep = (ms: number) =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, ms);
        if (demoAbortRef.current) clearTimeout(timer);
      });

    try {
      setGuidedStep({
        step: 1,
        total: 8,
        title: 'Step 1: Paramedic Speaks in Tamil / Tanglish',
        description:
          'Paramedic speaks in Tamil containing code-switched terms: "45 வயது ஆண் நோயாளி, ரோடு ஆக்சிடென்ட், BP eighty something, பல்ஸ் 110".',
      });
      const demoText =
        '45 வயது ஆண் நோயாளி. ரோடு ஆக்சிடென்ட். BP eighty something. பல்ஸ் 110. இன்னும் 8 நிமிடத்தில் மருத்துவமனைக்கு வருகிறோம்.';
      updateLiveTranscript(demoText);
      await sleep(2200);
      if (demoAbortRef.current) return;

      setGuidedStep({
        step: 2,
        total: 8,
        title: 'Step 2: Immediate Transmission',
        description:
          'Original Tamil transcript is immediately transmitted to hospital communication channel without waiting for AI parsing.',
      });
      const report = await sendEmergencyReport(demoText);
      await sleep(2000);
      if (demoAbortRef.current) return;

      setGuidedStep({
        step: 3,
        total: 8,
        title: 'Step 3: Hospital Receives Original Verbatim Report',
        description: 'Receiving hospital emergency team immediately reads the exact verbatim Tamil transcript.',
      });
      setSelectedCaseId(report.id);
      await sleep(2200);
      if (demoAbortRef.current) return;

      setGuidedStep({
        step: 4,
        total: 8,
        title: 'Step 4: Background Structured Extraction',
        description: 'Deterministic parser extracts Age (45), Gender (male), Pulse (110), ETA (8 min) in the background.',
      });
      await sleep(2400);
      if (demoAbortRef.current) return;

      setGuidedStep({
        step: 5,
        total: 8,
        title: 'Step 5: Ambiguity Flagged As UNVERIFIED',
        description: '"BP eighty something" is marked UNVERIFIED with amber badge. No blood pressure number was invented or guessed!',
      });
      await sleep(2400);
      if (demoAbortRef.current) return;

      setGuidedStep({
        step: 6,
        total: 8,
        title: 'Step 6: Hospital Acknowledges Receipt',
        description: 'Hospital staff clicks "Acknowledge Receipt" — delivery receipt confirmed to ambulance.',
      });
      await acknowledgeReport(report.id);
      await sleep(2200);
      if (demoAbortRef.current) return;

      setGuidedStep({
        step: 7,
        total: 8,
        title: 'Step 7: Hospital Sends Rapid Reply',
        description: 'Hospital dispatches directive: "Trauma bay ready. Confirm patient consciousness."',
      });
      await sendHospitalQuickReply('Trauma bay ready. Confirm patient consciousness.', 'trauma_bay', report.id);
      await sleep(2400);
      if (demoAbortRef.current) return;

      setGuidedStep({
        step: 8,
        total: 8,
        title: 'Step 8: Paramedic Receives Two-Way Reply',
        description: 'Hospital directive appears instantly on mobile paramedic interface with audio notification.',
      });
      await sleep(3500);
      if (demoAbortRef.current) return;

      setGuidedStep(null);
      setIsGuidedDemoActive(false);
    } catch {
      setIsGuidedDemoActive(false);
      setGuidedStep(null);
    }
  }, [sendEmergencyReport, acknowledgeReport, sendHospitalQuickReply, updateLiveTranscript]);

  const cancelGuidedDemo = useCallback(() => {
    demoAbortRef.current = true;
    setIsGuidedDemoActive(false);
    setGuidedStep(null);
  }, []);

  const resetAll = useCallback(() => {
    realtimeSync.broadcast('RESET_STATE', {});
    setAllHospitalCases(SEED_CASES);
    setActiveReport(null);
    setHospitalBannerReply(null);
    updateLiveTranscript('');
    clearRecordedAudio();
    setSpeechError(null);
    speechConnectionManager.resetTranscriptionStage();
    outboxManager.clear();
    offlineQueue.clearQueue();
    soundService.playSuccessChime();
  }, [clearRecordedAudio, setSpeechError, updateLiveTranscript]);

  return (
    <HandoverContext.Provider
      value={{
        currentRoute,
        navigateTo,
        language,
        setLanguage,
        isListening,
        isSpeaking,
        liveTranscript,
        setLiveTranscript: updateLiveTranscript,
        micVolume,
        recordingDuration,
        recordedAudioUrl,
        recordedAudioBlob,
        speechProviderType,
        setSpeechProviderType,
        speechError,
        speechDiagnostics,
        backendAsrProviders,
        dismissSpeechError,
        clearRecordedAudio,
        startVoiceInput,
        stopVoiceInput,
        audioInputDevices,
        selectedMicDeviceId,
        selectMicDevice,
        activeMicLabel,
        micPermissionStatus,
        lastAudioMetrics,
        refreshAudioDevices,
        runMicTest,
        speechServiceStatus,
        hasServerAsrCredentials,
        isSpeechProcessing,
        transcriptionStage,
        queuedAudioRecords,
        retryQueuedAudio,
        discardQueuedAudio,
        isDemoMode,
        toggleDemoMode,
        activeReport,
        hospitalBannerReply,
        sendEmergencyReport,
        sendParamedicFollowUp,
        dismissHospitalBanner,
        startNewCase,
        connectionState,
        backendError,
        dismissBackendError,
        outboxItems,
        flushOutbox,
        isOffline,
        toggleOfflineSimulation,
        allHospitalCases,
        selectedCaseId,
        setSelectedCaseId,
        hospitalVoiceReadout,
        setHospitalVoiceReadout,
        isAlertAudioActive,
        toggleHospitalAlert,
        acknowledgeReport,
        sendHospitalQuickReply,
        hospitalActionError,
        dismissHospitalActionError,
        updateCaseTranscript,
        togglePreparationItem,
        copySbarSummary,
        isGuidedDemoActive,
        guidedStep,
        runGuidedDemo,
        cancelGuidedDemo,
        loadDemoReport,
        resetAll,
      }}
    >
      {children}
    </HandoverContext.Provider>
  );
};

export const useHandover = (): HandoverContextValue => {
  const context = useContext(HandoverContext);
  if (!context) {
    throw new Error('useHandover must be used within a HandoverProvider');
  }
  return context;
};
