import React, { useState, useRef, useMemo, useEffect } from 'react';
import { useHandover } from '../../context/HandoverContext';
import {
  Mic,
  MicOff,
  Send,
  Wifi,
  WifiOff,
  AlertTriangle,
  CheckCircle2,
  Sparkles,
  MessageSquare,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Play,
  Pause,
  Trash2,
  Edit3,
  X,
  Clock,
  ArrowUpRight,
  Heart,
  Stethoscope,
  Activity,
  ShieldAlert,
} from 'lucide-react';
import type { ExtractedClinicalData, ExtractedReportFields, LanguageCode } from '../../types/handover';
import type { QueuedAudioRecord } from '../../services/speech/AudioStorageQueue';
import { LiveWaveformVisualizer } from '../Common/LiveWaveformVisualizer';
import { PatientHandoverTimeline } from '../Common/PatientHandoverTimeline';
import { AudioPlaybackBar, stopAllAudioPlayback } from '../Common/AudioPlaybackBar';
import { clinicalParser } from '../../services/parserService';

type EditableFieldKey =
  | 'age'
  | 'gender'
  | 'incidentType'
  | 'consciousness'
  | 'injuryDescription'
  | 'bp'
  | 'pulse'
  | 'spo2'
  | 'respiratoryRate'
  | 'interventions'
  | 'etaMinutes';

type HandoverWorkflowStage =
  | 'IDLE'
  | 'RECORDING'
  | 'PROCESSING'
  | 'REVIEW'
  | 'CONFIRMED'
  | 'SENT'
  | 'ACKNOWLEDGED';

const WORKFLOW_STAGES: HandoverWorkflowStage[] = [
  'IDLE',
  'RECORDING',
  'PROCESSING',
  'REVIEW',
  'CONFIRMED',
  'SENT',
  'ACKNOWLEDGED',
];

export const ParamedicEmergencyView: React.FC = () => {
  const {
    language,
    setLanguage,
    isListening,
    liveTranscript,
    setLiveTranscript,
    startVoiceInput,
    stopVoiceInput,
    micVolume,
    recordingDuration,
    recordedAudioUrl,
    clearRecordedAudio,
    speechProviderType,
    setSpeechProviderType,
    speechError,
    speechDiagnostics,
    backendAsrProviders,
    dismissSpeechError,
    activeReport,
    sendEmergencyReport,
    sendParamedicFollowUp,
    hospitalBannerReply,
    dismissHospitalBanner,
    startNewCase,
    connectionState,
    outboxItems,
    flushOutbox,
    isOffline,
    toggleOfflineSimulation,
    speechServiceStatus,
    hasServerAsrCredentials,
    isSpeechProcessing,
    transcriptionStage,
    queuedAudioRecords,
    retryQueuedAudio,
    discardQueuedAudio,
    isDemoMode,
    toggleDemoMode,
    audioInputDevices,
    selectedMicDeviceId,
    selectMicDevice,
    activeMicLabel,
    micPermissionStatus,
    lastAudioMetrics,
    refreshAudioDevices,
    runMicTest,
  } = useHandover();

  const [micTestResult, setMicTestResult] = useState<{
    ok: boolean;
    message: string;
    peak: number;
    rms: number;
  } | null>(null);
  const [isTestingMic, setIsTestingMic] = useState(false);

  const [isSending, setIsSending] = useState(false);
  const [isSyncingOutbox, setIsSyncingOutbox] = useState(false);
  const [followUpText, setFollowUpText] = useState('');
  const [focusedCategory, setFocusedCategory] = useState<'vitals' | 'treatment' | 'condition' | 'eta' | 'general'>('vitals');
  const [hasConfirmedCritical, setHasConfirmedCritical] = useState(false);
  const [hasConfirmedHandover, setHasConfirmedHandover] = useState(false);
  const [showExtractedDrawer, setShowExtractedDrawer] = useState(false);
  const [isEditingExtracted, setIsEditingExtracted] = useState(false);
  const [manualCorrections, setManualCorrections] = useState<Partial<Record<EditableFieldKey, string>>>({});
  const [isTranscriptEdited, setIsTranscriptEdited] = useState(false);

  // Queued audio playback state
  const [playingQueueAudioId, setPlayingQueueAudioId] = useState<string | null>(null);
  const [queueAudioUrl, setQueueAudioUrl] = useState<string | null>(null);
  const queueAudioRef = useRef<HTMLAudioElement | null>(null);

  const handleTogglePlayQueueAudio = (record: QueuedAudioRecord) => {
    if (playingQueueAudioId === record.id) {
      queueAudioRef.current?.pause();
      setPlayingQueueAudioId(null);
    } else {
      stopAllAudioPlayback(queueAudioRef.current);
      if (queueAudioUrl) {
        URL.revokeObjectURL(queueAudioUrl);
      }
      const url = URL.createObjectURL(record.blob);
      setQueueAudioUrl(url);
      setPlayingQueueAudioId(record.id);
      setTimeout(() => {
        if (queueAudioRef.current) {
          queueAudioRef.current.loop = false;
          queueAudioRef.current.play().catch(() => {});
        }
      }, 50);
    }
  };

  const handleQueueAudioEnded = () => {
    setPlayingQueueAudioId(null);
  };

  useEffect(() => {
    const audioEl = queueAudioRef.current;
    const handleStopAll = (ev: Event) => {
      const except = (ev as CustomEvent)?.detail?.except;
      if (audioEl && audioEl !== except) {
        audioEl.pause();
        setPlayingQueueAudioId(null);
      }
    };
    window.addEventListener('voxrelay-stop-all-playback', handleStopAll);
    return () => {
      window.removeEventListener('voxrelay-stop-all-playback', handleStopAll);
      if (audioEl) {
        audioEl.pause();
        audioEl.currentTime = 0;
      }
      if (queueAudioUrl) {
        URL.revokeObjectURL(queueAudioUrl);
      }
    };
  }, [queueAudioUrl]);

  const activeReportInput = liveTranscript;

  // Pre-flight extraction merged with any manual paramedic corrections
  const preFlightClinical = useMemo(() => {
    const text = activeReportInput.trim();
    const base = text
      ? (() => {
          try {
            return clinicalParser.parseTranscript(text);
          } catch {
            return {
              data: {
                age: null,
                gender: null,
                incident_type: null,
                consciousness: null,
                injury_condition: null,
                vitals: { bp: null, pulse: null, spo2: null, respiratory_rate: null },
                interventions: null,
                eta_minutes: null,
              } as ExtractedClinicalData,
              fields: clinicalParser.createDefaultFields(),
              sourceMappings: {},
              flags: { missing_fields: [], unclear_fields: [] },
              isDeltaUpdate: false,
              rawText: text,
            };
          }
        })()
      : null;

    if (!base) return null;

    const fields: ExtractedReportFields = JSON.parse(JSON.stringify(base.fields));
    const data: ExtractedClinicalData = JSON.parse(JSON.stringify(base.data));

    const applyCorrection = (key: EditableFieldKey, rawVal: string | undefined) => {
      if (rawVal === undefined) return;
      const trimmed = rawVal.trim();
      if (!trimmed) {
        (fields as any)[key] = { value: null, state: 'missing' };
        return;
      }
      if (key === 'age') {
        const num = parseInt(trimmed, 10);
        if (!isNaN(num) && num > 0 && num <= 125) {
          fields.age = { value: num, state: 'corrected', sourceText: 'Paramedic manual correction' };
          data.age = num;
        }
      } else if (key === 'gender') {
        const g = trimmed.toLowerCase();
        const norm = g.startsWith('f') ? 'female' : g.startsWith('m') ? 'male' : 'other';
        fields.gender = { value: norm, state: 'corrected', sourceText: 'Paramedic manual correction' };
        data.gender = norm;
      } else if (key === 'pulse') {
        const num = parseInt(trimmed, 10);
        if (!isNaN(num) && num >= 20 && num <= 260) {
          fields.pulse = { value: num, state: 'corrected', sourceText: 'Paramedic manual correction' };
          data.vitals.pulse = num;
        }
      } else if (key === 'spo2') {
        const num = parseInt(trimmed, 10);
        if (!isNaN(num) && num >= 30 && num <= 100) {
          fields.spo2 = { value: num, state: 'corrected', sourceText: 'Paramedic manual correction' };
          data.vitals.spo2 = num;
        }
      } else if (key === 'respiratoryRate') {
        const num = parseInt(trimmed, 10);
        if (!isNaN(num) && num >= 4 && num <= 80) {
          fields.respiratoryRate = { value: num, state: 'corrected', sourceText: 'Paramedic manual correction' };
          data.vitals.respiratory_rate = num;
        }
      } else if (key === 'etaMinutes') {
        const num = parseInt(trimmed, 10);
        if (!isNaN(num) && num >= 0 && num <= 240) {
          fields.etaMinutes = { value: num, state: 'corrected', sourceText: 'Paramedic manual correction' };
          data.eta_minutes = num;
        }
      } else if (key === 'bp') {
        fields.bp = { value: trimmed, state: 'corrected', sourceText: 'Paramedic manual correction' };
        data.vitals.bp = trimmed;
      } else if (key === 'incidentType') {
        fields.incidentType = { value: trimmed, state: 'corrected', sourceText: 'Paramedic manual correction' };
        data.incident_type = trimmed;
      } else if (key === 'consciousness') {
        fields.consciousness = { value: trimmed, state: 'corrected', sourceText: 'Paramedic manual correction' };
        data.consciousness = trimmed;
      } else if (key === 'injuryDescription') {
        fields.injuryDescription = { value: trimmed, state: 'corrected', sourceText: 'Paramedic manual correction' };
        data.injury_condition = trimmed;
      } else if (key === 'interventions') {
        fields.interventions = { value: trimmed, state: 'corrected', sourceText: 'Paramedic manual correction' };
        data.interventions = trimmed;
      }
    };

    (Object.keys(manualCorrections) as EditableFieldKey[]).forEach((k) =>
      applyCorrection(k, manualCorrections[k])
    );

    return { ...base, fields, data };
  }, [activeReportInput, manualCorrections]);

  // Evaluate clinical safety alerts (critical vitals + unverified ambiguities)
  const criticalAlerts = useMemo(() => {
    if (!preFlightClinical) return [];
    const alerts: { field: string; value: string; warning: string; isAmbiguous?: boolean; isCritical?: boolean }[] = [];
    const f = preFlightClinical.fields;

    if (f.bp.state === 'unverified') {
      alerts.push({
        field: 'Blood Pressure',
        value: f.bp.sourceText || 'Ambiguous',
        warning: 'Unclear speech phrasing. Marked UNVERIFIED — no number invented.',
        isAmbiguous: true,
      });
    } else if (f.bp.value) {
      const parts = f.bp.value.split('/');
      const sys = parseInt(parts[0], 10);
      if (!isNaN(sys)) {
        if (sys < 90) alerts.push({ field: 'Blood Pressure', value: `${f.bp.value} mmHg`, warning: 'Critical Hypotension / Shock Alert', isCritical: true });
        else if (sys > 180) alerts.push({ field: 'Blood Pressure', value: `${f.bp.value} mmHg`, warning: 'Hypertensive Crisis', isCritical: true });
      }
    }

    if (f.pulse.state === 'unverified') {
      alerts.push({
        field: 'Pulse Rate',
        value: f.pulse.sourceText || 'Unclear',
        warning: 'Qualitative/uncertain pulse description. Marked UNVERIFIED.',
        isAmbiguous: true,
      });
    } else if (f.pulse.value) {
      if (f.pulse.value > 120) alerts.push({ field: 'Pulse Rate', value: `${f.pulse.value} bpm`, warning: 'Severe Tachycardia', isCritical: true });
      else if (f.pulse.value < 50) alerts.push({ field: 'Pulse Rate', value: `${f.pulse.value} bpm`, warning: 'Severe Bradycardia', isCritical: true });
    }

    if (f.spo2.state === 'unverified') {
      alerts.push({
        field: 'Oxygen SpO2',
        value: f.spo2.sourceText || 'Unclear',
        warning: 'Qualitative oxygen status. Marked UNVERIFIED.',
        isAmbiguous: true,
      });
    } else if (f.spo2.value && f.spo2.value < 90) {
      alerts.push({ field: 'SpO2 Oxygen', value: `${f.spo2.value}%`, warning: 'Critical Hypoxemia', isCritical: true });
    }

    if (f.respiratoryRate.state === 'unverified') {
      alerts.push({
        field: 'Respiratory Rate',
        value: f.respiratoryRate.sourceText || 'Needs confirmation',
        warning: 'Qualitative breathing status without confirmed rate. Marked Needs confirmation.',
        isAmbiguous: true,
      });
    }

    if (f.age.state === 'unverified') {
      alerts.push({
        field: 'Patient Age',
        value: f.age.sourceText || 'Needs confirmation',
        warning: 'Approximate age stated. Marked Needs confirmation — no age invented.',
        isAmbiguous: true,
      });
    }

    if (f.etaMinutes.state === 'unverified') {
      alerts.push({
        field: 'Estimated Arrival Time',
        value: f.etaMinutes.sourceText || 'Needs confirmation',
        warning: 'Approximate ETA without confirmed minutes. Marked Needs confirmation.',
        isAmbiguous: true,
      });
    }

    if (f.consciousness.value === 'unconscious') {
      alerts.push({
        field: 'Consciousness Status',
        value: 'Unconscious',
        warning: 'Critical airway/neurological alert — confirm before transmission.',
        isCritical: true,
      });
    }

    return alerts;
  }, [preFlightClinical]);

  const workflowStage: HandoverWorkflowStage = useMemo(() => {
    if (isListening) return 'RECORDING';
    if (
      isSending ||
      isSpeechProcessing ||
      transcriptionStage === 'uploading' ||
      transcriptionStage === 'processing'
    ) {
      return 'PROCESSING';
    }
    if (activeReport && !activeReportInput.trim() && !recordedAudioUrl) {
      return activeReport.status === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : 'SENT';
    }
    if (activeReportInput.trim() || recordedAudioUrl) {
      if (hasConfirmedHandover || (criticalAlerts.length > 0 && hasConfirmedCritical)) {
        return 'CONFIRMED';
      }
      return 'REVIEW';
    }
    return 'IDLE';
  }, [
    isListening,
    isSending,
    isSpeechProcessing,
    transcriptionStage,
    activeReport,
    activeReportInput,
    recordedAudioUrl,
    hasConfirmedHandover,
    criticalAlerts.length,
    hasConfirmedCritical,
  ]);

  const stageFeedback: Record<HandoverWorkflowStage, string> = {
    IDLE: 'Ready — tap the microphone and speak naturally in English, Tamil, Hindi, or Tanglish.',
    RECORDING: 'Recording live voice & capturing original audio independently.',
    PROCESSING: isSending ? 'Transmitting verified handover to hospital...' : 'Processing audio & extracting patient details...',
    REVIEW: 'Review transcript, verify extracted details, and confirm before sending.',
    CONFIRMED: 'Clinical details confirmed — ready to transmit to hospital.',
    SENT:
      activeReport?.status === 'QUEUED' || activeReport?.status === 'QUEUED_OFFLINE'
        ? 'Saved locally offline — pending sync when connectivity returns.'
        : 'Handover delivered to hospital console — awaiting ER acknowledgement.',
    ACKNOWLEDGED: `Hospital acknowledged receipt${activeReport?.acknowledgedBy ? ` (${activeReport.acknowledgedBy})` : ''}.`,
  };

  const handleMicToggle = async () => {
    if (isListening) {
      await stopVoiceInput();
    } else {
      setHasConfirmedCritical(false);
      setHasConfirmedHandover(false);
      setManualCorrections({});
      setIsEditingExtracted(false);
      setIsTranscriptEdited(false);
      await startVoiceInput();
    }
  };

  const executeSend = async () => {
    if (isSending) return;
    const textToSend = activeReportInput.trim();
    if (!textToSend) return;

    setIsSending(true);
    try {
      await sendEmergencyReport(textToSend, {
        audioUrl: recordedAudioUrl || undefined,
        audioDurationSeconds: recordingDuration || undefined,
        isTranscriptEdited: isTranscriptEdited || Object.keys(manualCorrections).length > 0,
        overrideFields: preFlightClinical?.fields,
        overrideData: preFlightClinical?.data,
        overrideSourceMappings: preFlightClinical?.sourceMappings,
      });
      setLiveTranscript('');
      setManualCorrections({});
      setIsEditingExtracted(false);
      setIsTranscriptEdited(false);
      setHasConfirmedCritical(false);
      setHasConfirmedHandover(false);
      clearRecordedAudio();
    } finally {
      setIsSending(false);
    }
  };

  const handleSendToHospital = async () => {
    if (isSending) return;
    if (criticalAlerts.length > 0 && !hasConfirmedCritical) {
      return;
    }
    setHasConfirmedHandover(true);
    await executeSend();
  };

  const handleConfirmAndSend = async () => {
    setHasConfirmedCritical(true);
    setHasConfirmedHandover(true);
    await executeSend();
  };

  const handleManualSyncOutbox = async () => {
    setIsSyncingOutbox(true);
    try {
      await flushOutbox();
    } finally {
      setIsSyncingOutbox(false);
    }
  };

  const handleSendFollowUp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!followUpText.trim() || !activeReport) return;
    sendParamedicFollowUp(followUpText.trim(), focusedCategory);
    setFollowUpText('');
  };

  const handleFocusedCategorySelect = (cat: 'vitals' | 'treatment' | 'condition' | 'eta') => {
    setFocusedCategory(cat);
    if (cat === 'vitals') setFollowUpText('Pulse 120, oxygen 94%, BP 85/55');
    else if (cat === 'treatment') setFollowUpText('IV started 500ml normal saline, cervical collar secured');
    else if (cat === 'condition') setFollowUpText('Patient conscious and responding to verbal commands');
    else if (cat === 'eta') setFollowUpText('Approaching flyover, ETA 4 minutes');
  };

  const emergencyPresets = [
    {
      label: 'தமிழ் விபத்து (Tamil)',
      text: '45 வயது ஆண் நோயாளி. ரோடு ஆக்சிடென்ட். BP 80/50. பல்ஸ் 110. இன்னும் 8 நிமிடத்தில் மருத்துவமனைக்கு வருகிறோம்.',
    },
    {
      label: 'Tanglish Mixed',
      text: '45 male road accident, BP eighty by fifty irukku, pulse 110, ETA 8 minutes-ல reaching.',
    },
    {
      label: 'English Vitals',
      text: '45 male accident case, BP 80/50, pulse 110, oxygen 92, RR 22, we are reaching in 8 minutes',
    },
    {
      label: 'हिन्दी (Hindi)',
      text: '45 वर्ष पुरुष मरीज, सड़क दुर्घटना, बीपी 80/50, पल्स 110, ईटीए 8 मिनट में अस्पताल पहुंच रहे हैं.',
    },
    {
      label: 'తెలుగు (Telugu)',
      text: '45 సంవత్సరాల పురుషుడు, రోడ్డు ప్రమాదం, బీపీ 80/50, పల్స్ 110, ఈటీఏ 8 నిమిషాలు.',
    },
    {
      label: 'Ambiguous BP (Safety)',
      text: '40 male crush injury, BP eighty something, pulse very fast, reaching in 10 minutes',
    },
  ];

  const languages: { code: LanguageCode; label: string; native: string }[] = [
    { code: 'en-IN', label: 'India', native: 'English' },
    { code: 'ta-IN', label: 'Tamil', native: 'தமிழ்' },
    { code: 'hi-IN', label: 'Hindi', native: 'हिन्दी' },
    { code: 'ta-EN', label: 'Mixed', native: 'Tanglish' },
  ];

  const formatDuration = (sec: number): string => {
    const mins = Math.floor(sec / 60);
    const secs = sec % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const renderDeliveryBadge = (status?: string) => {
    switch (status) {
      case 'RECORDED':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-slate-100 text-slate-800 border border-slate-300">
            RECORDED LOCALLY
          </span>
        );
      case 'QUEUED':
      case 'QUEUED_OFFLINE':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-amber-100 text-amber-900 border border-amber-300 shadow-sm animate-pulse">
            <Clock className="w-3.5 h-3.5 text-amber-700" />
            QUEUED — WILL SEND ON CONNECT
          </span>
        );
      case 'SENDING':
      case 'UPLOADING':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-sky-100 text-sky-900 border border-sky-300 shadow-sm">
            <RefreshCw className="w-3.5 h-3.5 text-sky-700 animate-spin" />
            UPLOADING TO SERVER...
          </span>
        );
      case 'FAILED':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-rose-100 text-rose-900 border border-rose-300 shadow-sm">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-700" />
            DELIVERY FAILED — RETRY
          </span>
        );
      case 'SENT_TO_SERVER':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-blue-50 text-blue-900 border border-blue-200 shadow-sm">
            <ArrowUpRight className="w-3.5 h-3.5 text-blue-600" />
            DELIVERED TO SERVER (AWAITING ER)
          </span>
        );
      case 'RECEIVED_BY_HOSPITAL':
      case 'DELIVERED':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-teal-50 text-teal-900 border border-teal-300 shadow-sm">
            <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
            DELIVERED TO HOSPITAL
          </span>
        );
      case 'ACKNOWLEDGED':
        return (
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black bg-emerald-100 text-emerald-950 border border-emerald-400 shadow-sm">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
            ACKNOWLEDGED BY APEX ER
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700">
            DRAFT
          </span>
        );
    }
  };

  const renderStatePill = (state?: string) => {
    const s = (state || 'missing').toLowerCase();
    const cls =
      s === 'confirmed'
        ? 'bg-teal-100 text-teal-800'
        : s === 'corrected'
        ? 'bg-indigo-100 text-indigo-800'
        : s === 'unverified'
        ? 'bg-amber-100 text-amber-900'
        : 'bg-slate-200 text-slate-600';
    const label =
      s === 'confirmed'
        ? 'Confirmed'
        : s === 'corrected'
        ? 'Confirmed'
        : s === 'unverified'
        ? 'Needs confirmation'
        : 'Not provided';
    return <span className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase ${cls}`}>{label}</span>;
  };

  return (
    <div className="w-full max-w-lg mx-auto flex flex-col min-h-[calc(100vh-5rem)] justify-between px-3.5 py-3 text-slate-800 antialiased font-sans">
      <audio
        ref={queueAudioRef}
        src={queueAudioUrl || undefined}
        onEnded={handleQueueAudioEnded}
        className="hidden"
      />

      {/* 1. HEADER & STATUS BAR */}
      <header className="bg-[#0A1628] text-white rounded-2xl p-3.5 shadow-md border border-slate-700/60 mb-3">
        <div className="flex items-center justify-between gap-2 mb-2.5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-teal-500/20 border border-teal-400/40 flex items-center justify-center text-teal-300 font-black text-xs tracking-tighter">
              108
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-black tracking-tight text-sm text-white">VOXRELAY</span>
                <span className="text-[10px] bg-teal-950 text-teal-300 border border-teal-700/50 px-1.5 py-0.2 rounded font-mono font-bold">
                  AMB-108
                </span>
              </div>
              <p className="text-[11px] text-slate-300 font-medium truncate">
                Speak once. Deliver a verified handover.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 justify-end">
            <div
              className={`flex items-center gap-1.5 px-2 py-1 rounded-xl text-[10px] font-black border ${
                activeReport?.status === 'ACKNOWLEDGED'
                  ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-300'
                  : activeReport?.status === 'QUEUED' || activeReport?.status === 'QUEUED_OFFLINE'
                  ? 'bg-amber-950/80 border-amber-500/60 text-amber-300'
                  : activeReport
                  ? 'bg-teal-950/80 border-teal-500/50 text-teal-300'
                  : 'bg-slate-900 border-slate-700 text-slate-300'
              }`}
              title="Emergency case status"
            >
              <span className="uppercase">{workflowStage}</span>
            </div>

            {outboxItems.length > 0 && !isOffline && (
              <button
                type="button"
                onClick={handleManualSyncOutbox}
                disabled={isSyncingOutbox}
                className="flex items-center gap-1 px-2 py-1 rounded-xl text-[10px] font-black bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30 transition cursor-pointer"
                title="Sync or retry queued reports now"
              >
                <RefreshCw className={`w-3 h-3 ${isSyncingOutbox ? 'animate-spin' : ''}`} />
                <span>Sync ({outboxItems.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => toggleOfflineSimulation(!isOffline)}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-bold transition active:scale-95 cursor-pointer ${
                isOffline || connectionState === 'OFFLINE_SIMULATED'
                  ? 'bg-amber-950 border border-amber-500 text-amber-300 animate-pulse'
                  : connectionState === 'CONNECTED'
                  ? 'bg-slate-800/80 border border-slate-700 text-teal-300 hover:bg-slate-800'
                  : 'bg-rose-950/80 border border-rose-500/50 text-rose-300'
              }`}
              title="Toggle network dead-zone offline simulation"
            >
              {isOffline || connectionState === 'OFFLINE_SIMULATED' ? (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                  <span>OFFLINE ({outboxItems.length})</span>
                </>
              ) : connectionState === 'CONNECTED' ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-teal-400" />
                  <Wifi className="w-3.5 h-3.5 text-teal-400" />
                  <span>ONLINE</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-rose-400" />
                  <span>{connectionState}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Pre-recording Language Selector */}
        <div className="pt-2 border-t border-slate-800 text-xs">
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[11px] text-slate-300 font-bold uppercase tracking-wider">
              Speech Language:
            </span>
            <span className="text-[10px] text-teal-300 font-medium">
              {isOffline
                ? 'Offline: audio saved locally'
                : speechServiceStatus === 'DEMO_MODE'
                ? 'Demo Mode Active'
                : 'Browser Speech (Free)'}
            </span>
          </div>
          <div id="speech-lang-selector" className="grid grid-cols-4 gap-1.5">
            {languages.map((l) => (
              <button
                key={l.code}
                type="button"
                data-testid={`lang-btn-${l.code}`}
                onClick={() => setLanguage(l.code)}
                disabled={isListening}
                className={`py-1.5 px-2 rounded-xl text-xs font-bold transition flex flex-col items-center justify-center cursor-pointer disabled:opacity-60 ${
                  language === l.code
                    ? 'bg-teal-600 text-white shadow-md ring-1 ring-teal-400'
                    : 'text-slate-300 hover:text-white bg-slate-900/80 border border-slate-800'
                }`}
              >
                <span className="text-xs font-black">{l.native}</span>
                <span className="text-[9px] opacity-75 font-sans">{l.label}</span>
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* 1.5 WORKFLOW STAGE STEPPER */}
      <section aria-label="Handover Workflow State" className="bg-white rounded-2xl p-3 border border-slate-200 shadow-xs mb-3">
        <div className="flex items-center justify-between gap-1 overflow-x-auto pb-1">
          {WORKFLOW_STAGES.map((stage, idx) => {
            const activeIdx = WORKFLOW_STAGES.indexOf(workflowStage);
            const isCurrent = stage === workflowStage;
            const isDone = idx < activeIdx;
            return (
              <div key={stage} className="flex items-center gap-1 shrink-0">
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[9px] font-black tracking-tight transition ${
                    isCurrent
                      ? stage === 'RECORDING'
                        ? 'bg-rose-600 text-white'
                        : stage === 'ACKNOWLEDGED'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-[#0A1628] text-white'
                      : isDone
                      ? 'bg-teal-100 text-teal-800'
                      : 'bg-slate-100 text-slate-400'
                  }`}
                >
                  {stage}
                </span>
                {idx < WORKFLOW_STAGES.length - 1 && (
                  <span className="text-[10px] text-slate-300 font-bold">→</span>
                )}
              </div>
            );
          })}
        </div>
        <p className="text-[11px] font-semibold text-slate-700 mt-1">
          {stageFeedback[workflowStage]}
        </p>
      </section>

      {/* ACTIVE SPEECH UPLOADING / PROCESSING / SUCCESS STATE */}
      {(isSpeechProcessing || transcriptionStage === 'uploading' || transcriptionStage === 'processing') && (
        <div className="mb-3 p-3 bg-sky-50 border border-sky-300 text-sky-950 rounded-2xl text-xs font-bold flex items-center justify-between shadow-xs animate-pulse">
          <div className="flex items-center gap-2.5">
            <RefreshCw className="w-4 h-4 text-sky-600 animate-spin" />
            <span>
              {transcriptionStage === 'uploading'
                ? 'Uploading recorded WAV audio to backend...'
                : 'Transcribing speech via OpenAI Whisper...'}
            </span>
          </div>
          <span className="text-[10px] font-mono text-sky-800 bg-sky-100 px-2 py-0.5 rounded-full border border-sky-300">
            {transcriptionStage === 'uploading' ? 'UPLOADING' : 'PROCESSING'}
          </span>
        </div>
      )}
      {!isSpeechProcessing && transcriptionStage === 'success' && !speechError && liveTranscript && (
        <div className="mb-3 p-2.5 bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-2xl text-xs font-semibold flex items-center justify-between shadow-xs">
          <span>Transcript received from OpenAI Whisper — verify and edit below before sending.</span>
          <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded-full border border-emerald-300">
            TRANSCRIBED
          </span>
        </div>
      )}

      {/* DEMO MODE BANNER */}
      {isDemoMode && (
        <div className="mb-3 p-3 bg-indigo-50 border border-indigo-300 text-indigo-950 rounded-2xl text-xs flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
            <span className="font-medium">
              <strong className="font-bold text-indigo-950">DEMO SIMULATION ACTIVE:</strong> Synthetic samples enabled when speech falls back. Never presented as real ASR.
            </span>
          </div>
          <button
            type="button"
            onClick={() => toggleDemoMode(false)}
            className="text-[10px] font-bold text-indigo-800 underline hover:text-indigo-950 ml-2 shrink-0 cursor-pointer"
          >
            Exit Demo
          </button>
        </div>
      )}

      {/* SPEECH PERMISSION / SERVICE ERROR BANNER */}
      {speechError && (
        <div
          role="alert"
          className="bg-amber-50 border-2 border-amber-400 text-amber-950 rounded-2xl p-3.5 shadow-md mb-3 flex items-start justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5 flex-1">
            <div className="p-1.5 bg-amber-500 text-white rounded-lg mt-0.5 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-amber-900">
                  {speechError.type === 'not-allowed'
                    ? 'Microphone Permission Required'
                    : speechError.type === 'language-not-supported'
                    ? 'Language Engine Limitation'
                    : 'Speech Recognition Notice'}
                </span>
                {recordedAudioUrl && (
                  <span className="text-[10px] bg-emerald-100 text-emerald-950 px-2 py-0.5 rounded-full font-bold border border-emerald-300">
                    Audio Recorded Safely
                  </span>
                )}
              </div>
              <p className="text-xs font-semibold text-amber-950 mt-1">{speechError.message}</p>
              <p className="text-[11px] text-amber-800 mt-1 font-medium bg-amber-100/70 p-1.5 rounded-lg border border-amber-200">
                {speechError.suggestion}
              </p>

              <div className="flex flex-wrap items-center gap-2 mt-2.5">
                {speechError.type !== 'not-allowed' && (
                  <button
                    type="button"
                    onClick={() => {
                      dismissSpeechError();
                      void startVoiceInput();
                    }}
                    className="flex items-center gap-1 px-2.5 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold transition cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Retry Recording</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    dismissSpeechError();
                    document.getElementById('emergency-report-input')?.focus();
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded-lg text-xs font-bold transition cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Type / Edit Transcript</span>
                </button>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissSpeechError}
            className="p-1 text-amber-700 hover:text-amber-900 rounded-lg hover:bg-amber-200 cursor-pointer"
            title="Dismiss notice"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 2. HOSPITAL DIRECTIVE BANNER */}
      {hospitalBannerReply && (
        <aside
          aria-label="Incoming Hospital Reply Banner"
          className="bg-[#0A1628] border-2 border-teal-500 rounded-2xl p-3.5 text-teal-100 shadow-lg mb-3 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <div className="p-2 bg-teal-600 text-white rounded-xl shrink-0 mt-0.5 shadow-sm">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-black uppercase tracking-wider text-teal-400">
                  HOSPITAL APEX DIRECTIVE
                </span>
                <span className="text-[10px] text-teal-300 font-mono">
                  {new Date(hospitalBannerReply.timestamp).toLocaleTimeString()}
                </span>
              </div>
              <p className="text-sm font-bold text-white mt-0.5">{hospitalBannerReply.message}</p>
              {hospitalBannerReply.acknowledgedBy && (
                <p className="text-[10px] text-teal-300 mt-1">From: {hospitalBannerReply.acknowledgedBy}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={dismissHospitalBanner}
            className="text-xs text-teal-300 hover:text-white px-2 py-1 rounded-lg bg-teal-900/60 font-semibold cursor-pointer"
          >
            Dismiss
          </button>
        </aside>
      )}

      {/* 3. PRIMARY EMERGENCY REPORTING SCREEN */}
      <section
        aria-label="Emergency Report Drafting"
        className="bg-white rounded-3xl p-4 sm:p-5 shadow-xl border border-slate-200/80 mb-3 flex-1 flex flex-col justify-between"
      >
        <div>
          <div className="flex items-center justify-between mb-2">
            <span className="text-xs font-extrabold tracking-wider text-[#0A1628] uppercase flex items-center gap-1.5">
              <span className={`w-2.5 h-2.5 rounded-full inline-block ${isListening ? 'bg-rose-600 animate-ping' : 'bg-teal-600'}`} />
              Sanjeevani-108 Voice Handover
            </span>
            <span className="text-[11px] text-slate-500 font-medium">
              {isListening ? 'Recording Active' : 'Step 1: Speak or Type'}
            </span>
          </div>

          {/* MICROPHONE BUTTON & DURATION */}
          <div className="flex flex-col items-center justify-center my-2 py-1">
            {isListening && (
              <div className="flex items-center gap-1.5 bg-rose-100 text-rose-800 border border-rose-300 px-3 py-1 rounded-full text-xs font-black mb-2">
                <span className="w-2 h-2 rounded-full bg-rose-600 animate-ping" />
                <span>REC {formatDuration(recordingDuration)}</span>
              </div>
            )}

            <button
              type="button"
              onClick={handleMicToggle}
              aria-label={isListening ? 'Stop Recording' : 'Start Recording'}
              className={`relative w-24 h-24 sm:w-28 sm:h-28 rounded-full flex flex-col items-center justify-center transition-all duration-200 shadow-xl active:scale-95 cursor-pointer select-none ${
                isListening
                  ? 'bg-rose-600 text-white ring-8 ring-rose-200'
                  : 'bg-[#0A1628] text-white hover:bg-slate-800 ring-4 ring-slate-100'
              }`}
            >
              {isListening ? (
                <>
                  <MicOff className="w-10 h-10 sm:w-11 sm:h-11" />
                  <span className="text-[10px] font-black uppercase tracking-wider mt-1">Stop</span>
                </>
              ) : (
                <>
                  <Mic className="w-10 h-10 sm:w-11 sm:h-11 text-teal-400" />
                  <span className="text-[10px] font-bold uppercase tracking-wider mt-1 text-slate-300">
                    Tap to Speak
                  </span>
                </>
              )}

              {isListening && micVolume > 10 && (
                <span
                  className="absolute inset-0 rounded-full border-4 border-rose-400 opacity-60 pointer-events-none"
                  style={{ transform: `scale(${1 + micVolume / 75})` }}
                />
              )}
            </button>

            {isListening ? (
              <div className="w-full mt-2">
                <LiveWaveformVisualizer
                  isRecording={isListening}
                  durationSeconds={recordingDuration}
                  volume={micVolume}
                />
                <p className="text-xs font-bold text-slate-700 mt-1 text-center">
                  Listening in {languages.find((l) => l.code === language)?.native || language}...
                </p>
              </div>
            ) : (
              <p className="text-xs font-semibold text-slate-600 mt-2 text-center">
                Tap mic to record &amp; transcribe, or type report directly below
              </p>
            )}

            {/* UNIFIED AUDIO PLAYBACK BAR (Play/Pause, Replay, Progress, Duration, Delete) */}
            {!isListening && recordedAudioUrl && (
              <div className="w-full mt-2.5">
                <AudioPlaybackBar
                  src={recordedAudioUrl}
                  title={`Recorded Voice Dispatch (${formatDuration(recordingDuration)})`}
                  subtitle="Verify your recording before sending to hospital"
                  knownDurationSeconds={recordingDuration}
                  badgeText="RECORDED"
                  onDelete={clearRecordedAudio}
                />
              </div>
            )}
          </div>

          {/* STEP 2: VERIFY & EDIT TRANSCRIPT (Source of Truth) */}
          <div className="mt-2">
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="emergency-report-input" className="block text-xs font-bold text-slate-700">
                Original Speech Transcript (Source of Truth)
              </label>
              {activeReportInput && (
                <span className="text-[11px] font-semibold text-teal-700 flex items-center gap-1">
                  <Edit3 className="w-3 h-3" />
                  <span>Editable before sending</span>
                </span>
              )}
            </div>
            <textarea
              id="emergency-report-input"
              value={activeReportInput}
              onChange={(e) => {
                const nextText = e.target.value;
                setLiveTranscript(nextText);
                if (!nextText.trim()) {
                  setManualCorrections({});
                  setIsEditingExtracted(false);
                }
                setIsTranscriptEdited(true);
                setHasConfirmedCritical(false);
                setHasConfirmedHandover(false);
              }}
              placeholder="Speak or type patient handover (e.g. 45 வயது ஆண் நோயாளி. ரோடு ஆக்சிடென்ட். BP 80/50. பல்ஸ் 110. இன்னும் 8 நிமிடத்தில் வருகிறோம்.)"
              rows={3}
              className="w-full p-3 rounded-2xl border border-slate-300 text-slate-900 text-sm font-medium focus:ring-2 focus:ring-teal-500 focus:border-teal-500 outline-none transition bg-slate-50 placeholder:text-slate-400 leading-relaxed font-sans"
            />

            {/* LIVE ASR & RECOGNITION DIAGNOSTICS STRIP */}
            <details className="mt-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-[11px] text-slate-700">
              <summary className="cursor-pointer font-bold flex items-center justify-between gap-2 select-none">
                <span className="truncate">
                  Audio &amp; ASR Settings: {speechDiagnostics.providerName} •{' '}
                  <span
                    className={
                      speechDiagnostics.connectionStatus === 'error' ||
                      speechDiagnostics.connectionStatus === 'disabled'
                        ? 'text-amber-700'
                        : speechDiagnostics.connectionStatus === 'listening'
                        ? 'text-rose-700'
                        : 'text-teal-700'
                    }
                  >
                    {speechDiagnostics.connectionStatus.toUpperCase()}
                  </span>
                  {activeMicLabel ? ` • Mic: ${activeMicLabel}` : ''}
                </span>
                {speechDiagnostics.failureCategoryLabel && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold shrink-0">
                    {speechDiagnostics.failureCategoryLabel}
                  </span>
                )}
              </summary>
              <div className="mt-2 pt-2 border-t border-slate-200 space-y-2 text-[10px] font-mono">
                <div className="flex flex-wrap items-center justify-between gap-1.5 font-sans pb-1.5 border-b border-slate-200">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-slate-600 font-bold mr-1">ASR Engine:</span>
                    <button
                      type="button"
                      onClick={() => setSpeechProviderType('webspeech')}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold cursor-pointer ${
                        speechProviderType === 'webspeech'
                          ? 'bg-teal-600 text-white'
                          : 'bg-white border border-slate-300 text-slate-700'
                      }`}
                    >
                      Web Speech (Free)
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpeechProviderType('whisper_bhashini')}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold cursor-pointer ${
                        speechProviderType === 'whisper_bhashini'
                          ? 'bg-teal-600 text-white'
                          : 'bg-white border border-slate-300 text-slate-700'
                      }`}
                    >
                      Whisper (Optional)
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpeechProviderType('diagnostic_mock')}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold cursor-pointer ${
                        speechProviderType === 'diagnostic_mock'
                          ? 'bg-teal-600 text-white'
                          : 'bg-white border border-slate-300 text-slate-700'
                      }`}
                    >
                      Test Corpus
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpeechProviderType('wispr_api')}
                      title={
                        backendAsrProviders?.wispr_api?.notes ||
                        'Disabled placeholder awaiting official Wispr developer access'
                      }
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold cursor-pointer ${
                        speechProviderType === 'wispr_api'
                          ? 'bg-amber-600 text-white'
                          : 'bg-white border border-slate-300 text-slate-500'
                      }`}
                    >
                      Wispr (Pending)
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleDemoMode()}
                    className={`px-2 py-0.5 rounded-lg text-[10px] font-bold cursor-pointer ${
                      isDemoMode
                        ? 'bg-indigo-600 text-white'
                        : 'bg-white border border-slate-300 text-slate-600'
                    }`}
                  >
                    Demo: {isDemoMode ? 'ON' : 'OFF'}
                  </button>
                </div>
                <div>
                  Engine: <strong>{speechDiagnostics.provider}</strong> | Lang:{' '}
                  <strong>{speechDiagnostics.language}</strong> | Start:{' '}
                  <strong>{speechDiagnostics.recognitionStarted ? 'yes' : 'no'}</strong> | Audio:{' '}
                  <strong>{speechDiagnostics.audioStarted ? 'yes' : 'no'}</strong> | Speech:{' '}
                  <strong>{speechDiagnostics.speechDetected ? 'yes' : 'no'}</strong>
                </div>
                <div>
                  Partial: <strong>{speechDiagnostics.partialTranscript || '(none)'}</strong> | Final:{' '}
                  <strong>{speechDiagnostics.finalTranscript || '(none)'}</strong>
                </div>
                <div>
                  Error Code: <strong>{speechDiagnostics.exactErrorCode || 'none'}</strong> | Category:{' '}
                  <strong>{speechDiagnostics.failureCategoryLabel || 'None'}</strong>
                </div>
                {speechDiagnostics.tanglishNote && (
                  <div className="text-amber-800 font-sans">{speechDiagnostics.tanglishNote}</div>
                )}
                {speechDiagnostics.recentEvents.length > 0 && (
                  <div className="text-slate-500 break-words">
                    Events: {speechDiagnostics.recentEvents.join(' -> ')}
                  </div>
                )}

                <div className="pt-2 mt-2 border-t border-slate-200 font-sans space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800">
                      Microphone Diagnostics ({micPermissionStatus.toUpperCase()})
                    </span>
                    <button
                      type="button"
                      disabled={isListening || isTestingMic}
                      onClick={async () => {
                        setIsTestingMic(true);
                        try {
                          const r = await runMicTest();
                          setMicTestResult({ ok: r.ok, message: r.message, peak: r.peak, rms: r.rms });
                        } finally {
                          setIsTestingMic(false);
                        }
                      }}
                      className="px-2 py-0.5 rounded bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-[10px] font-bold cursor-pointer"
                    >
                      {isTestingMic ? 'Measuring 1.2s...' : 'Test Mic Signal'}
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <label htmlFor="mic-device-select" className="text-[10px] font-semibold text-slate-600 shrink-0">
                      Mic Input:
                    </label>
                    <select
                      id="mic-device-select"
                      value={selectedMicDeviceId || ''}
                      disabled={isListening}
                      onFocus={() => void refreshAudioDevices()}
                      onChange={(e) => selectMicDevice(e.target.value || null)}
                      className="flex-1 min-w-0 text-[10px] px-1.5 py-0.5 rounded border border-slate-300 bg-white text-slate-800"
                    >
                      <option value="">
                        System Default Microphone{!selectedMicDeviceId && activeMicLabel ? ` (${activeMicLabel})` : ''}
                      </option>
                      {audioInputDevices.map((dev, idx) => (
                        <option key={dev.deviceId || idx} value={dev.deviceId}>
                          {dev.label || `Microphone ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </div>

                  {activeMicLabel && (
                    <div className="text-[10px] text-slate-600" data-testid="active-mic-label">
                      Active Microphone: <strong className="text-slate-800">{activeMicLabel}</strong>
                    </div>
                  )}

                  {lastAudioMetrics && (
                    <div className="text-[10px] font-mono text-slate-700">
                      Last Capture Peak: <strong>{lastAudioMetrics.peakAmplitude.toFixed(4)}</strong> | RMS:{' '}
                      <strong>{lastAudioMetrics.rmsAmplitude.toFixed(4)}</strong> | Status:{' '}
                      <strong className={lastAudioMetrics.isSilent ? 'text-rose-700' : lastAudioMetrics.isLowLevel ? 'text-amber-700' : 'text-teal-700'}>
                        {lastAudioMetrics.isSilent
                          ? 'DIGITAL SILENCE'
                          : lastAudioMetrics.isLowLevel
                          ? 'LOW LEVEL (AUTO-NORMALIZED)'
                          : 'VOICE/SIGNAL OK'}
                      </strong>
                    </div>
                  )}

                  {micTestResult && (
                    <div
                      className={`p-1.5 rounded border text-[10px] font-semibold ${
                        micTestResult.ok
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-rose-50 border-rose-200 text-rose-900'
                      }`}
                    >
                      {micTestResult.message}
                    </div>
                  )}
                </div>
              </div>
            </details>
          </div>

          {/* STEP 3: VERIFY & CORRECT EXTRACTED PATIENT DETAILS BEFORE SENDING */}
          {preFlightClinical && (
            <div className="mt-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-black uppercase tracking-wider text-[#0A1628] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-teal-600" />
                  Extracted Patient Information
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditingExtracted(!isEditingExtracted)}
                    className="text-[11px] font-bold text-teal-700 hover:text-teal-900 flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>{isEditingExtracted ? 'Done Editing' : 'Correct Fields'}</span>
                  </button>
                  {criticalAlerts.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setHasConfirmedHandover((v) => !v)}
                      className={`text-[10px] font-black px-2 py-0.5 rounded-lg border transition cursor-pointer ${
                        hasConfirmedHandover
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-700 border-slate-300 hover:border-teal-500'
                      }`}
                    >
                      {hasConfirmedHandover ? 'Confirmed' : 'Confirm Details'}
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                {(
                  [
                    { key: 'age', label: 'Patient Age', val: preFlightClinical.fields.age.value ? `${preFlightClinical.fields.age.value} yrs` : '', field: preFlightClinical.fields.age },
                    { key: 'incidentType', label: 'Incident Type', val: preFlightClinical.fields.incidentType.value || '', field: preFlightClinical.fields.incidentType },
                    { key: 'injuryDescription', label: 'Injuries', val: preFlightClinical.fields.injuryDescription.value || '', field: preFlightClinical.fields.injuryDescription },
                    { key: 'consciousness', label: 'Consciousness', val: preFlightClinical.fields.consciousness.value ? preFlightClinical.fields.consciousness.value.replace(/_/g, ' ') : '', field: preFlightClinical.fields.consciousness },
                    { key: 'bp', label: 'Blood Pressure', val: preFlightClinical.fields.bp.value ? `${preFlightClinical.fields.bp.value} mmHg` : '', field: preFlightClinical.fields.bp },
                    { key: 'pulse', label: 'Heart Rate (Pulse)', val: preFlightClinical.fields.pulse.value ? `${preFlightClinical.fields.pulse.value} bpm` : '', field: preFlightClinical.fields.pulse },
                    { key: 'spo2', label: 'Oxygen Saturation', val: preFlightClinical.fields.spo2.value ? `${preFlightClinical.fields.spo2.value}%` : '', field: preFlightClinical.fields.spo2 },
                    { key: 'interventions', label: 'Treatment Provided', val: preFlightClinical.fields.interventions.value || '', field: preFlightClinical.fields.interventions },
                    { key: 'etaMinutes', label: 'Estimated Arrival', val: preFlightClinical.fields.etaMinutes.value !== null && preFlightClinical.fields.etaMinutes.value !== undefined ? `${preFlightClinical.fields.etaMinutes.value} min` : '', field: preFlightClinical.fields.etaMinutes },
                    { key: 'gender', label: 'Gender', val: preFlightClinical.fields.gender.value || '', field: preFlightClinical.fields.gender },
                  ] as { key: EditableFieldKey; label: string; val: string; field: any }[]
                ).map((item) => (
                  <div
                    key={item.key}
                    className={`p-2 rounded-xl border ${
                      item.field.state === 'unverified'
                        ? 'bg-amber-50 border-amber-300'
                        : item.field.state === 'corrected'
                        ? 'bg-indigo-50 border-indigo-300'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-0.5">
                      <span className="text-[10px] font-bold text-slate-500 uppercase">{item.label}</span>
                      {renderStatePill(item.field.state)}
                    </div>
                    {isEditingExtracted ? (
                      <input
                        type="text"
                        value={manualCorrections[item.key] !== undefined ? manualCorrections[item.key] : item.val}
                        onChange={(e) => {
                          setManualCorrections((prev) => ({ ...prev, [item.key]: e.target.value }));
                          setHasConfirmedCritical(false);
                          setHasConfirmedHandover(false);
                        }}
                        placeholder={item.field.state === 'unverified' ? 'Needs confirmation — enter exact' : 'Not provided'}
                        className="w-full px-1.5 py-0.5 text-xs font-bold text-slate-900 bg-slate-50 border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-teal-500"
                      />
                    ) : (
                      <div className="font-bold text-slate-800 truncate">
                        {item.val || (item.field.state === 'unverified' ? 'Needs confirmation' : 'Not provided')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* CRITICAL / UNVERIFIED CONFIRMATION PROMPT */}
          {criticalAlerts.length > 0 && !hasConfirmedCritical && (
            <div className="mt-2.5 p-3 rounded-2xl bg-rose-50 border-2 border-rose-400 text-rose-950 shadow-sm">
              <div className="flex items-center gap-2 mb-1.5">
                <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="text-xs font-black uppercase text-rose-900 tracking-tight">
                  Confirm Critical / Unverified Details Before Transmission
                </span>
              </div>
              <div className="space-y-1 text-xs mb-2.5">
                {criticalAlerts.map((ca, idx) => (
                  <div
                    key={idx}
                    className={`p-2 rounded-xl border flex items-center justify-between gap-2 ${
                      ca.isAmbiguous
                        ? 'bg-amber-100 border-amber-300 text-amber-950'
                        : 'bg-white border-rose-200 text-rose-900'
                    }`}
                  >
                    <div>
                      <span className="font-extrabold">{ca.field}:</span>{' '}
                      <span className="font-mono font-bold">{ca.value}</span>
                      <p className="text-[10px] opacity-80 mt-0.5">{ca.warning}</p>
                    </div>
                    <span
                      className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full shrink-0 ${
                        ca.isAmbiguous ? 'bg-amber-200 text-amber-900' : 'bg-rose-200 text-rose-900'
                      }`}
                    >
                      {ca.isAmbiguous ? 'Needs confirmation' : 'Critical'}
                    </span>
                  </div>
                ))}
              </div>
              <button
                type="button"
                disabled={isSending}
                onClick={handleConfirmAndSend}
                className="w-full py-2 px-3 bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white rounded-xl text-xs font-black shadow-sm transition active:scale-95 cursor-pointer flex items-center justify-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{isSending ? 'TRANSMITTING...' : 'Confirm Clinical Details & Transmit Now'}</span>
              </button>
            </div>
          )}

          {/* QUICK PRESET CHIPS */}
          <div className="mt-2.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
              Quick Test Scenarios:
            </span>
            <div className="flex flex-wrap gap-1.5">
              {emergencyPresets.map((p, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => {
                    setLiveTranscript(p.text);
                    setManualCorrections({});
                    setIsTranscriptEdited(false);
                    setHasConfirmedCritical(false);
                    setHasConfirmedHandover(false);
                  }}
                  className="text-[11px] bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 px-2.5 py-1 rounded-xl font-medium transition cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* PENDING OUTBOX QUEUE (Text + Audio) */}
          {outboxItems.length > 0 && (
            <div className="mt-3 p-3 rounded-2xl bg-amber-50 border border-amber-300">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-black uppercase tracking-wider text-amber-950 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-700" />
                  Pending Outbox ({outboxItems.length})
                </span>
                {!isOffline && (
                  <button
                    type="button"
                    onClick={handleManualSyncOutbox}
                    disabled={isSyncingOutbox}
                    className="text-[10px] font-bold px-2 py-0.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white cursor-pointer"
                  >
                    {isSyncingOutbox ? 'Syncing...' : 'Retry All'}
                  </button>
                )}
              </div>
              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {outboxItems.map((item) => (
                  <div key={item.id} className="p-2 rounded-xl bg-white border border-amber-200 text-xs flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800 truncate">"{item.report.originalReport}"</p>
                      <span className="text-[10px] text-slate-500 font-mono">
                        State: <strong>{item.deliveryState}</strong>
                        {item.hasAudioAttachment ? ' • Audio Persisted' : ''}
                        {item.lastError ? ` • ${item.lastError}` : ''}
                      </span>
                    </div>
                    <span
                      className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full shrink-0 ${
                        item.deliveryState === 'FAILED'
                          ? 'bg-rose-100 text-rose-800'
                          : item.deliveryState === 'UPLOADING'
                          ? 'bg-sky-100 text-sky-800'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {item.deliveryState}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* OFFLINE AUDIO RECORDINGS QUEUE (IndexedDB) */}
          {queuedAudioRecords.length > 0 && (
            <div className="mt-3 p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-black uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-teal-600" />
                  Saved Audio Recordings ({queuedAudioRecords.length})
                </span>
                <span className="text-[10px] text-slate-400 font-mono">IndexedDB</span>
              </div>

              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                {queuedAudioRecords.map((rec) => {
                  const isPlayingThis = playingQueueAudioId === rec.id;
                  return (
                    <div
                      key={rec.id}
                      className="p-2 bg-white border border-slate-200 rounded-xl flex items-center justify-between gap-2 text-xs shadow-2xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() => handleTogglePlayQueueAudio(rec)}
                          className="w-7 h-7 rounded-lg bg-teal-600 hover:bg-teal-700 text-white flex items-center justify-center shrink-0 cursor-pointer"
                          title={isPlayingThis ? 'Pause Audio' : 'Play Audio'}
                        >
                          {isPlayingThis ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                        </button>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-bold text-slate-900 truncate">
                              Audio ({formatDuration(rec.durationSeconds)})
                            </span>
                            <span
                              className={`text-[9px] font-black uppercase px-1.5 py-0.2 rounded-full ${
                                rec.status === 'completed'
                                  ? 'bg-teal-100 text-teal-800'
                                  : rec.status === 'processing'
                                  ? 'bg-sky-100 text-sky-800'
                                  : rec.status === 'failed'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {rec.status}
                            </span>
                          </div>
                          <span className="text-[10px] text-slate-400 font-mono block">
                            {new Date(rec.createdAt).toLocaleTimeString()} • {rec.language}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {rec.status !== 'completed' && hasServerAsrCredentials && (
                          <button
                            type="button"
                            onClick={() => retryQueuedAudio(rec.id)}
                            disabled={isSpeechProcessing}
                            className="px-2 py-1 bg-teal-50 hover:bg-teal-100 border border-teal-300 text-teal-800 rounded-lg text-[10px] font-bold transition flex items-center gap-1 cursor-pointer disabled:opacity-40"
                          >
                            <RefreshCw className={`w-3 h-3 ${isSpeechProcessing ? 'animate-spin' : ''}`} />
                            <span>Transcribe</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => discardQueuedAudio(rec.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 transition cursor-pointer"
                          title="Discard saved audio"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* PROMINENT SEND TO HOSPITAL BUTTON */}
        <div className="mt-4 pt-3 border-t border-slate-100">
          <button
            type="button"
            disabled={!activeReportInput.trim() || isSending}
            onClick={handleSendToHospital}
            className={`w-full py-4 px-4 rounded-2xl font-black text-base flex items-center justify-center gap-2.5 transition shadow-lg active:scale-[0.98] cursor-pointer ${
              activeReportInput.trim() && !isSending
                ? criticalAlerts.length > 0 && !hasConfirmedCritical
                  ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-700/25 ring-2 ring-rose-400/40'
                  : 'bg-teal-600 hover:bg-teal-700 text-white shadow-teal-700/25 ring-2 ring-teal-500/30'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed'
            }`}
          >
            {isSending ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin" />
                <span>TRANSMITTING ORIGINAL REPORT...</span>
              </>
            ) : criticalAlerts.length > 0 && !hasConfirmedCritical ? (
              <>
                <AlertTriangle className="w-5 h-5 text-white" />
                <span>CONFIRM CRITICAL VALUES ABOVE TO SEND</span>
              </>
            ) : (
              <>
                <Send className="w-5 h-5" />
                <span>SEND TO HOSPITAL</span>
              </>
            )}
          </button>
        </div>
      </section>

      {/* 4. ACTIVE CASE STATUS, FOCUSED UPDATES & CONTINUOUS TIMELINE */}
      {activeReport && (
        <section
          aria-label="Active Case Telemetry"
          className="bg-white rounded-2xl p-4 shadow-md border border-slate-200 mb-3 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span className="font-bold text-xs text-[#0A1628]">Case {activeReport.id}</span>
              <span className="text-[10px] text-slate-400 font-mono">
                {new Date(activeReport.createdAt).toLocaleTimeString()}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {renderDeliveryBadge(activeReport.status)}
              <button
                type="button"
                onClick={() => {
                  setManualCorrections({});
                  setIsEditingExtracted(false);
                  setIsTranscriptEdited(false);
                  setHasConfirmedCritical(false);
                  setHasConfirmedHandover(false);
                  startNewCase();
                }}
                className="px-2 py-1 text-[10px] font-bold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 cursor-pointer"
              >
                New Case
              </button>
            </div>
          </div>

          {activeReport.audioUrl && (
            <AudioPlaybackBar
              src={activeReport.audioUrl}
              title={`Sent Voice Recording (${activeReport.audioDurationSeconds ? `${activeReport.audioDurationSeconds}s` : 'Audio'})`}
              subtitle="Manual playback of transmitted paramedic audio"
              knownDurationSeconds={activeReport.audioDurationSeconds}
              badgeText="ATTACHED"
            />
          )}

          {activeReport.audioUploadError && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold">
              Report text delivered, but audio upload failed: {activeReport.audioUploadError}
            </div>
          )}

          <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/80">
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] font-extrabold uppercase text-slate-500 tracking-wider">
                Initial Scene Verbatim Report:
              </span>
              {activeReport.speechLanguage && (
                <span className="text-[10px] font-bold text-teal-700 bg-teal-50 px-1.5 py-0.5 rounded border border-teal-200">
                  [{activeReport.speechLanguage}]
                </span>
              )}
            </div>
            <p className="text-xs text-slate-900 font-medium whitespace-pre-wrap leading-relaxed font-sans">
              "{activeReport.originalReport}"
            </p>
          </div>

          {/* SHORT FOCUSED VOICE UPDATES */}
          <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-black uppercase text-[#0A1628] flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-teal-600" />
                Short Focused Updates
              </span>
              <span className="text-[10px] text-slate-400 font-medium">1-Tap Categories</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 mb-2.5">
              <button
                type="button"
                onClick={() => handleFocusedCategorySelect('vitals')}
                className={`py-1.5 px-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer border ${
                  focusedCategory === 'vitals'
                    ? 'bg-rose-600 text-white border-rose-600 shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Heart className="w-3 h-3" />
                <span>Vitals</span>
              </button>
              <button
                type="button"
                onClick={() => handleFocusedCategorySelect('treatment')}
                className={`py-1.5 px-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer border ${
                  focusedCategory === 'treatment'
                    ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Stethoscope className="w-3 h-3" />
                <span>Treatment</span>
              </button>
              <button
                type="button"
                onClick={() => handleFocusedCategorySelect('condition')}
                className={`py-1.5 px-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer border ${
                  focusedCategory === 'condition'
                    ? 'bg-teal-600 text-white border-teal-600 shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Activity className="w-3 h-3" />
                <span>Condition</span>
              </button>
              <button
                type="button"
                onClick={() => handleFocusedCategorySelect('eta')}
                className={`py-1.5 px-2 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1 cursor-pointer border ${
                  focusedCategory === 'eta'
                    ? 'bg-amber-600 text-white border-amber-600 shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <Clock className="w-3 h-3" />
                <span>ETA</span>
              </button>
            </div>

            <form onSubmit={handleSendFollowUp} className="flex gap-2">
              <input
                type="text"
                value={followUpText}
                onChange={(e) => setFollowUpText(e.target.value)}
                placeholder="Type short update (e.g. 'Pulse 120, oxygen 94%')..."
                className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-1 focus:ring-teal-500 bg-white text-slate-800 placeholder:text-slate-400 font-sans"
              />
              <button
                type="submit"
                disabled={!followUpText.trim()}
                className="px-3 py-2 bg-[#0A1628] text-white rounded-xl text-xs font-bold hover:bg-slate-800 disabled:opacity-40 transition cursor-pointer shrink-0 shadow-sm"
              >
                Update
              </button>
            </form>
          </div>

          <div className="pt-2">
            <PatientHandoverTimeline report={activeReport} />
          </div>

          <div className="mt-3 pt-2.5 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setShowExtractedDrawer(!showExtractedDrawer)}
              className="w-full flex items-center justify-between text-xs font-bold text-slate-600 hover:text-slate-900 py-1 cursor-pointer"
            >
              <span className="flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-teal-600" />
                Transmitted Clinical Fields (Verification States)
              </span>
              {showExtractedDrawer ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showExtractedDrawer && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-2 pt-1 text-[11px]">
                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-400 text-[10px] uppercase font-bold">Patient Age</div>
                  <div className="font-bold text-slate-800">
                    {activeReport.fields?.age?.value ? `${activeReport.fields.age.value} yrs` : activeReport.fields?.age?.state === 'unverified' ? 'Needs confirmation' : 'Not provided'}
                  </div>
                  {renderStatePill(activeReport.fields?.age?.state)}
                </div>

                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-400 text-[10px] uppercase font-bold">Incident Type</div>
                  <div className="font-bold text-slate-800">{activeReport.fields?.incidentType?.value || 'Not provided'}</div>
                  {renderStatePill(activeReport.fields?.incidentType?.state)}
                </div>

                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-400 text-[10px] uppercase font-bold">Injuries</div>
                  <div className="font-bold text-slate-800">{activeReport.fields?.injuryDescription?.value || 'Not provided'}</div>
                  {renderStatePill(activeReport.fields?.injuryDescription?.state)}
                </div>

                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-400 text-[10px] uppercase font-bold">Consciousness</div>
                  <div className="font-bold text-slate-800 capitalize">{activeReport.fields?.consciousness?.value?.replace(/_/g, ' ') || 'Not provided'}</div>
                  {renderStatePill(activeReport.fields?.consciousness?.state)}
                </div>

                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-400 text-[10px] uppercase font-bold">Blood Pressure</div>
                  <div className="font-bold text-slate-800">
                    {activeReport.fields?.bp?.value || (activeReport.fields?.bp?.state === 'unverified' ? 'Needs confirmation' : 'Not provided')}
                  </div>
                  {renderStatePill(activeReport.fields?.bp?.state)}
                </div>

                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-400 text-[10px] uppercase font-bold">Heart Rate</div>
                  <div className="font-bold text-slate-800">
                    {activeReport.fields?.pulse?.value ? `${activeReport.fields.pulse.value} bpm` : activeReport.fields?.pulse?.state === 'unverified' ? 'Needs confirmation' : 'Not provided'}
                  </div>
                  {renderStatePill(activeReport.fields?.pulse?.state)}
                </div>

                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-400 text-[10px] uppercase font-bold">Oxygen Saturation</div>
                  <div className="font-bold text-slate-800">
                    {activeReport.fields?.spo2?.value ? `${activeReport.fields.spo2.value}%` : activeReport.fields?.spo2?.state === 'unverified' ? 'Needs confirmation' : 'Not provided'}
                  </div>
                  {renderStatePill(activeReport.fields?.spo2?.state)}
                </div>

                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-400 text-[10px] uppercase font-bold">Treatment</div>
                  <div className="font-bold text-slate-800">{activeReport.fields?.interventions?.value || 'Not provided'}</div>
                  {renderStatePill(activeReport.fields?.interventions?.state)}
                </div>

                <div className="p-2 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-slate-400 text-[10px] uppercase font-bold">ETA</div>
                  <div className="font-bold text-slate-800">
                    {activeReport.fields?.etaMinutes?.value !== null && activeReport.fields?.etaMinutes?.value !== undefined
                      ? `${activeReport.fields.etaMinutes.value} min`
                      : activeReport.fields?.etaMinutes?.state === 'unverified'
                      ? 'Needs confirmation'
                      : 'Not provided'}
                  </div>
                  {renderStatePill(activeReport.fields?.etaMinutes?.state)}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      <footer className="text-center py-2 text-[11px] text-slate-400">
        <span>VOXRELAY Emergency Handover • "Speak once. Deliver a verified handover."</span>
      </footer>
    </div>
  );
};
