import React, { useState } from 'react';
import { useHandover } from '../../context/HandoverContext';
import { PatientHandoverTimeline } from '../Common/PatientHandoverTimeline';
import { AudioPlaybackBar } from '../Common/AudioPlaybackBar';
import {
  Hospital,
  BellRing,
  CheckCircle2,
  Clock,
  Send,
  Copy,
  Check,
  MessageSquare,
  Activity,
  User,
  Heart,
  Droplet,
  Stethoscope,
  Sparkles,
  Radio,
  Wind,
  AlertTriangle,
  X,
  Edit3,
} from 'lucide-react';

export const HospitalReceivingView: React.FC = () => {
  const {
    allHospitalCases,
    selectedCaseId,
    setSelectedCaseId,
    acknowledgeReport,
    sendHospitalQuickReply,
    hospitalActionError,
    dismissHospitalActionError,
    updateCaseTranscript,
    togglePreparationItem,
    copySbarSummary,
    connectionState,
  } = useHandover();

  const [customReply, setCustomReply] = useState('');
  const [copiedToast, setCopiedToast] = useState(false);
  const [isPlayingVoiceNote, setIsPlayingVoiceNote] = useState(false);
  const [isSubmittingAction, setIsSubmittingAction] = useState(false);
  const [isEditingTranscript, setIsEditingTranscript] = useState(false);
  const [transcriptDraft, setTranscriptDraft] = useState('');
  const [isSavingTranscript, setIsSavingTranscript] = useState(false);

  const currentCase =
    allHospitalCases.find((c) => c.id === selectedCaseId) ||
    allHospitalCases[0];

  const handleStartTranscriptEdit = () => {
    if (!currentCase) return;
    setTranscriptDraft(currentCase.editedTranscript || currentCase.originalReport);
    setIsEditingTranscript(true);
  };

  const handleSaveTranscriptEdit = async () => {
    if (!currentCase || !transcriptDraft.trim() || isSavingTranscript) return;
    setIsSavingTranscript(true);
    try {
      const ok = await updateCaseTranscript(currentCase.id, transcriptDraft);
      if (ok) {
        setIsEditingTranscript(false);
      }
    } finally {
      setIsSavingTranscript(false);
    }
  };

  const handleCopySbar = () => {
    if (currentCase) {
      copySbarSummary(currentCase);
      setCopiedToast(true);
      setTimeout(() => setCopiedToast(false), 2200);
    }
  };

  const handleAcknowledge = async () => {
    if (!currentCase || isSubmittingAction) return;
    setIsSubmittingAction(true);
    try {
      await acknowledgeReport(currentCase.id);
    } finally {
      setIsSubmittingAction(false);
    }
  };

  const handleQuickReply = async (text: string) => {
    if (!currentCase || isSubmittingAction) return;
    setIsSubmittingAction(true);
    try {
      await sendHospitalQuickReply(text, 'general', currentCase.id);
    } finally {
      setIsSubmittingAction(false);
    }
  };

  const handleCustomReplySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customReply.trim() || !currentCase || isSubmittingAction) return;
    setIsSubmittingAction(true);
    try {
      const ok = await sendHospitalQuickReply(customReply.trim(), 'general', currentCase.id);
      if (ok) {
        setCustomReply('');
      }
    } finally {
      setIsSubmittingAction(false);
    }
  };

  const quickReplies = [
    { label: 'Trauma bay ready.', text: 'Trauma bay ready.' },
    { label: 'Prepare Trauma Bay.', text: 'Trauma bay prepared. Direct entry to Resus Bay 1.' },
    { label: 'Confirm consciousness.', text: 'Please confirm patient consciousness and pupil response.' },
    { label: 'Direct to CT scan.', text: 'Prepare for direct transfer to CT room upon arrival.' },
    { label: 'Blood bank standby.', text: 'O-negative uncrossed blood on standby at trauma bay.' },
  ];

  const renderStateBadge = (state?: string) => {
    const s = (state || 'missing').toLowerCase();
    const cls =
      s === 'confirmed'
        ? 'bg-teal-100 text-teal-800'
        : s === 'corrected'
        ? 'bg-indigo-100 text-indigo-800 border border-indigo-300'
        : s === 'unverified'
        ? 'bg-amber-100 text-amber-900 border border-amber-300'
        : 'bg-slate-200 text-slate-600';
    const label =
      s === 'confirmed'
        ? 'Confirmed'
        : s === 'corrected'
        ? 'Confirmed'
        : s === 'unverified'
        ? 'Needs confirmation'
        : 'Not provided';
    return (
      <span className={`text-[9px] font-black px-1.5 py-0.5 rounded uppercase ${cls}`}>
        {label}
      </span>
    );
  };

  return (
    <div className="w-full max-w-7xl mx-auto px-4 py-5 font-sans text-slate-800 antialiased">
      {/* 1. DESKTOP HOSPITAL COMMAND HEADER */}
      <header className="bg-[#0A1628] text-white rounded-3xl p-5 shadow-lg border border-slate-700/60 mb-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-2xl bg-teal-500/20 border border-teal-400/40 flex items-center justify-center text-teal-300 shadow-md">
              <Hospital className="w-7 h-7" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-black tracking-tight text-white">
                  VOXRELAY HOSPITAL RECEIVING CONSOLE
                </h1>
                <span className="text-[10px] font-black uppercase tracking-wider text-teal-300 bg-teal-950 px-2 py-0.5 rounded-full border border-teal-600/50">
                  EMERGENCY TRIAGE
                </span>
              </div>
              <p className="text-xs text-slate-300 font-medium">
                Speak once. Deliver a verified handover. • Silent Mode (manual audio playback only)
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start md:self-auto">
            <div className="flex items-center gap-1.5 px-3 py-2 bg-slate-900 border border-slate-700/80 rounded-xl text-xs font-bold text-slate-300">
              <Radio className={`w-3.5 h-3.5 ${connectionState === 'CONNECTED' ? 'text-teal-400' : 'text-amber-400'}`} />
              <span>Fleet Hub: {connectionState === 'CONNECTED' ? 'LIVE' : connectionState}</span>
            </div>

            {currentCase && (
              <button
                type="button"
                onClick={handleCopySbar}
                className="flex items-center gap-1.5 px-3 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-xl text-xs font-bold transition shadow-sm cursor-pointer"
                title="Copy standard medical handover summary to clipboard"
              >
                {copiedToast ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedToast ? 'SBAR Copied!' : 'Copy SBAR'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Action error banner */}
      {hospitalActionError && (
        <div role="alert" className="mb-4 p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-bold flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{hospitalActionError}</span>
          </div>
          <button
            type="button"
            onClick={dismissHospitalActionError}
            className="p-1 rounded-lg hover:bg-rose-200 text-rose-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 2. MAIN SPLIT GRID */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <aside aria-label="Inbound Ambulance Fleet" className="lg:col-span-4 space-y-3">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-black uppercase tracking-wider text-slate-500">
              Inbound Ambulance Fleet ({allHospitalCases.length})
            </span>
            <span className="text-[11px] text-teal-700 font-bold flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-teal-500 animate-ping" />
              Live Telemetry
            </span>
          </div>

          <div className="space-y-2.5 max-h-[calc(100vh-16rem)] overflow-y-auto pr-1">
            {allHospitalCases.map((c) => {
              const isSelected = c.id === currentCase?.id;
              const isAcknowledged = c.status === 'ACKNOWLEDGED';

              return (
                <div
                  key={c.id}
                  onClick={() => {
                    setSelectedCaseId(c.id);
                    setIsEditingTranscript(false);
                  }}
                  className={`p-4 rounded-2xl border transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-white border-teal-500 shadow-md ring-2 ring-teal-100'
                      : 'bg-white hover:bg-slate-50 border-slate-200 shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-extrabold text-sm text-[#0A1628]">{c.id}</span>
                    <span
                      className={`text-[10px] font-black px-2 py-0.5 rounded-full uppercase ${
                        c.priority === 'CRITICAL'
                          ? 'bg-rose-100 text-rose-800 border border-rose-300'
                          : 'bg-amber-100 text-amber-800 border border-amber-300'
                      }`}
                    >
                      {c.priority}
                    </span>
                  </div>

                  <p className="text-xs text-slate-700 font-medium line-clamp-2 mb-2 italic">
                    "{c.originalReport}"
                  </p>

                  <div className="flex items-center justify-between text-[11px] pt-2 border-t border-slate-100">
                    <span className="text-slate-500 font-medium">
                      ETA: <strong>{c.fields?.etaMinutes?.value !== null && c.fields?.etaMinutes?.value !== undefined ? `${c.fields.etaMinutes.value} min` : 'Not provided'}</strong>
                    </span>
                    <span className={`font-bold flex items-center gap-1 ${isAcknowledged ? 'text-teal-700' : 'text-amber-700'}`}>
                      {isAcknowledged ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Acknowledged</span>
                        </>
                      ) : (
                        <>
                          <Clock className="w-3.5 h-3.5" />
                          <span>Needs Ack</span>
                        </>
                      )}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {currentCase ? (
          <main aria-label="Incoming Emergency Case Detail" className="lg:col-span-8 space-y-4">
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-rose-600 text-white rounded-xl">
                  <BellRing className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-black uppercase text-rose-800 tracking-wider">
                      ACTIVE INBOUND AMBULANCE
                    </span>
                    <span className="text-xs font-mono font-bold text-rose-900 bg-rose-100 px-2 py-0.5 rounded border border-rose-300">
                      {currentCase.id}
                    </span>
                  </div>
                  <p className="text-xs text-rose-700 font-medium mt-0.5">
                    {currentCase.ambulanceId} • Paramedic: {currentCase.paramedicName}
                  </p>
                </div>
              </div>

              <div>
                {currentCase.status === 'ACKNOWLEDGED' ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-black bg-emerald-100 text-emerald-950 border border-emerald-400">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                    RECEIPT ACKNOWLEDGED
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isSubmittingAction}
                    onClick={handleAcknowledge}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-black bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white shadow-md active:scale-95 transition cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    ACKNOWLEDGE RECEIPT
                  </button>
                )}
              </div>
            </div>

            {/* ORIGINAL PARAMEDIC REPORT (Source of Truth) */}
            <div className="bg-white rounded-3xl p-5 shadow-md border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 mb-3">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-teal-600 inline-block" />
                  <h2 className="text-sm font-black uppercase tracking-wider text-[#0A1628]">
                    Original Paramedic Report (Source of Truth)
                  </h2>
                </div>
                <div className="flex items-center gap-3 text-xs text-slate-500 font-mono">
                  <span>Transmitted: {new Date(currentCase.createdAt).toLocaleTimeString()}</span>
                  <span>•</span>
                  <span>
                    ETA:{' '}
                    <strong className="text-teal-700 font-black">
                      {currentCase.fields?.etaMinutes?.value !== null && currentCase.fields?.etaMinutes?.value !== undefined
                        ? `${currentCase.fields.etaMinutes.value} mins`
                        : currentCase.fields?.etaMinutes?.state === 'unverified'
                        ? 'Needs confirmation'
                        : 'Not provided'}
                    </strong>
                  </span>
                </div>
              </div>

              {isEditingTranscript ? (
                <div className="space-y-2">
                  <textarea
                    value={transcriptDraft}
                    onChange={(e) => setTranscriptDraft(e.target.value)}
                    rows={3}
                    aria-label="Edit case transcript"
                    className="w-full p-3 rounded-2xl border border-teal-400 bg-slate-50 text-slate-900 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                  <div className="flex items-center gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setIsEditingTranscript(false)}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isSavingTranscript || !transcriptDraft.trim()}
                      onClick={handleSaveTranscriptEdit}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-teal-600 hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
                    >
                      {isSavingTranscript ? 'Saving...' : 'Save Transcript'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <blockquote className="bg-slate-50 border-l-4 border-teal-600 rounded-r-2xl p-4 text-slate-900 text-base font-semibold leading-relaxed shadow-inner font-sans">
                    "{currentCase.editedTranscript || currentCase.originalReport}"
                  </blockquote>
                  {currentCase.editedTranscript && currentCase.editedTranscript !== currentCase.originalReport && (
                    <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
                      <span className="font-bold text-slate-600">Original paramedic transcript:</span> "{currentCase.originalReport}"
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 mt-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  {currentCase.speechLanguage && (
                    <span className="text-[11px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-lg">
                      {currentCase.speechLanguage === 'ta-IN'
                        ? 'தமிழ் (Tamil • ta-IN)'
                        : currentCase.speechLanguage === 'ta-EN'
                        ? 'Tanglish (Mixed • ta-EN)'
                        : currentCase.speechLanguage === 'hi-IN'
                        ? 'हिंदी (Hindi • hi-IN)'
                        : currentCase.speechLanguage === 'te-IN'
                        ? 'తెలుగు (Telugu • te-IN)'
                        : 'English (en-IN)'}
                    </span>
                  )}
                  {currentCase.speechProvider && (
                    <span className="text-[10px] font-mono font-medium text-slate-600 bg-slate-100 border border-slate-200 px-2 py-0.5 rounded-lg">
                      ASR: {currentCase.speechProvider === 'webspeech' ? 'Web Speech API' : currentCase.speechProvider === 'whisper_bhashini' ? 'OpenAI Whisper (Server)' : currentCase.speechProvider === 'wispr_api' ? 'Wispr API (Placeholder)' : 'Test Corpus'}
                    </span>
                  )}
                  {currentCase.isTranscriptEdited && (
                    <span className="text-[10px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-lg">
                      Transcript Edited
                    </span>
                  )}
                </div>

                {!isEditingTranscript && (
                  <button
                    type="button"
                    onClick={handleStartTranscriptEdit}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>Edit Transcript</span>
                  </button>
                )}
              </div>

              {/* Paramedic Original Audio Playback Widget */}
              {currentCase.audioUrl && (
                <div className="mt-3">
                  <AudioPlaybackBar
                    src={currentCase.audioUrl}
                    title={`Paramedic Original Audio Dispatch (${currentCase.audioDurationSeconds ? `${currentCase.audioDurationSeconds}s` : 'Audio'})`}
                    subtitle="Play, pause, scrub, or replay the exact ambulance voice recording"
                    knownDurationSeconds={currentCase.audioDurationSeconds}
                    badgeText="VOICE PRESERVED"
                    onPlayStateChange={setIsPlayingVoiceNote}
                  />
                </div>
              )}
            </div>

            {/* STRUCTURED CLINICAL TELEMETRY & VERIFICATION STATES (All 10 Fields) */}
            <div className="bg-white rounded-3xl p-5 shadow-md border border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100 mb-4">
                <h3 className="text-sm font-black uppercase tracking-wider text-[#0A1628] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-teal-600" />
                  Extracted Clinical Telemetry & Verification States
                </h3>
                <span className="text-[11px] text-slate-500 font-medium">
                  Teal = Confirmed • Amber = Needs confirmation • Gray = Not provided
                </span>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                {/* Age & Gender */}
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                      <User className="w-3 h-3" /> Patient Age
                    </span>
                    {renderStateBadge(currentCase.fields?.age?.state)}
                  </div>
                  <div className="text-sm font-black text-slate-900">
                    {currentCase.fields?.age?.value ? `${currentCase.fields.age.value} yrs` : currentCase.fields?.age?.state === 'unverified' ? 'Needs confirmation' : 'Not provided'}
                    {currentCase.fields?.gender?.value ? `, ${currentCase.fields.gender.value}` : ''}
                  </div>
                </div>

                {/* Blood Pressure */}
                <div className={`p-3 rounded-2xl border ${currentCase.fields?.bp?.state === 'unverified' ? 'bg-amber-50 border-amber-300' : 'bg-slate-50 border-slate-200'}`}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                      <Activity className="w-3 h-3" /> Blood Pressure
                    </span>
                    {renderStateBadge(currentCase.fields?.bp?.state)}
                  </div>
                  <div className="text-sm font-black text-slate-900">
                    {currentCase.fields?.bp?.value
                      ? `${currentCase.fields.bp.value} mmHg`
                      : currentCase.fields?.bp?.state === 'unverified'
                      ? 'Needs confirmation'
                      : 'Not provided'}
                  </div>
                  {currentCase.fields?.bp?.note && (
                    <p className="text-[10px] text-amber-800 mt-1 leading-tight">{currentCase.fields.bp.note}</p>
                  )}
                </div>

                {/* Heart Rate / Pulse */}
                <div className={`p-3 rounded-2xl border ${currentCase.fields?.pulse?.state === 'unverified' ? 'bg-amber-50 border-amber-300' : 'bg-slate-50 border-slate-200'}`}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                      <Heart className="w-3 h-3" /> Heart Rate
                    </span>
                    {renderStateBadge(currentCase.fields?.pulse?.state)}
                  </div>
                  <div className="text-sm font-black text-slate-900">
                    {currentCase.fields?.pulse?.value
                      ? `${currentCase.fields.pulse.value} bpm`
                      : currentCase.fields?.pulse?.state === 'unverified'
                      ? 'Needs confirmation'
                      : 'Not provided'}
                  </div>
                  {currentCase.fields?.pulse?.note && (
                    <p className="text-[10px] text-amber-800 mt-1 leading-tight">{currentCase.fields.pulse.note}</p>
                  )}
                </div>

                {/* Oxygen Saturation (SpO2) */}
                <div className={`p-3 rounded-2xl border ${currentCase.fields?.spo2?.state === 'unverified' ? 'bg-amber-50 border-amber-300' : 'bg-slate-50 border-slate-200'}`}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                      <Droplet className="w-3 h-3" /> Oxygen Sat.
                    </span>
                    {renderStateBadge(currentCase.fields?.spo2?.state)}
                  </div>
                  <div className="text-sm font-black text-slate-900">
                    {currentCase.fields?.spo2?.value
                      ? `${currentCase.fields.spo2.value}%`
                      : currentCase.fields?.spo2?.state === 'unverified'
                      ? 'Needs confirmation'
                      : 'Not provided'}
                  </div>
                </div>

                {/* Respiratory Rate */}
                <div className={`p-3 rounded-2xl border ${currentCase.fields?.respiratoryRate?.state === 'unverified' ? 'bg-amber-50 border-amber-300' : 'bg-slate-50 border-slate-200'}`}>
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-bold uppercase text-slate-400 flex items-center gap-1">
                      <Wind className="w-3 h-3" /> Resp Rate
                    </span>
                    {renderStateBadge(currentCase.fields?.respiratoryRate?.state)}
                  </div>
                  <div className="text-sm font-black text-slate-900">
                    {currentCase.fields?.respiratoryRate?.value
                      ? `${currentCase.fields.respiratoryRate.value}/min`
                      : currentCase.fields?.respiratoryRate?.state === 'unverified'
                      ? 'Needs confirmation'
                      : 'Not provided'}
                  </div>
                </div>
              </div>

              {/* Incident Type, Consciousness, Condition & Interventions */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-bold uppercase text-slate-400">
                      Incident Type &amp; Consciousness
                    </span>
                    {renderStateBadge(currentCase.fields?.incidentType?.state)}
                  </div>
                  <p className="text-xs font-bold text-slate-800">
                    {currentCase.fields?.incidentType?.value || 'Not provided'}
                    {' • Consciousness: '}
                    <span className="capitalize">
                      {currentCase.fields?.consciousness?.value
                        ? currentCase.fields.consciousness.value.replace(/_/g, ' ')
                        : 'Not provided'}
                    </span>
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-bold uppercase text-slate-400">
                      Reported Injuries
                    </span>
                    {renderStateBadge(currentCase.fields?.injuryDescription?.state)}
                  </div>
                  <p className="text-xs font-bold text-slate-800">
                    {currentCase.fields?.injuryDescription?.value ||
                      currentCase.data?.injury_condition ||
                      'Not provided'}
                  </p>
                </div>

                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 md:col-span-2">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[10px] font-bold uppercase text-slate-400">
                      Treatment Provided &amp; Estimated Arrival Time
                    </span>
                    {renderStateBadge(currentCase.fields?.interventions?.state)}
                  </div>
                  <p className="text-xs font-bold text-slate-800">
                    {currentCase.fields?.interventions?.value ||
                      currentCase.data?.interventions ||
                      'Not provided'}
                    {' • '}
                    ETA: {currentCase.fields?.etaMinutes?.value !== null && currentCase.fields?.etaMinutes?.value !== undefined ? `${currentCase.fields.etaMinutes.value} min` : currentCase.fields?.etaMinutes?.state === 'unverified' ? 'Needs confirmation' : 'Not provided'}
                  </p>
                </div>
              </div>
            </div>

            {/* CONTINUOUS PATIENT HANDOVER TIMELINE */}
            <div className="bg-white rounded-3xl p-5 shadow-md border border-slate-200">
              <PatientHandoverTimeline
                report={currentCase}
                isPlayingAudio={isPlayingVoiceNote}
              />
            </div>

            {/* OPERATIONAL PREPARATION CHECKLIST */}
            <div className="bg-white rounded-3xl p-5 shadow-md border border-slate-200">
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-100 mb-3">
                <div className="flex items-center gap-2">
                  <Stethoscope className="w-4 h-4 text-teal-600" />
                  <h3 className="text-sm font-black uppercase tracking-wider text-[#0A1628]">
                    Trauma Bay Preparation Guidance
                  </h3>
                </div>
                <span className="text-[10px] text-slate-400 font-semibold bg-slate-100 px-2.5 py-0.5 rounded-full">
                  Operational Checklist Only • Not a Diagnosis
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {currentCase.preparations && currentCase.preparations.map((prep) => (
                  <label
                    key={prep.id}
                    className={`flex items-start gap-3 p-3 rounded-2xl border transition cursor-pointer ${
                      prep.assigned
                        ? 'bg-teal-50/70 border-teal-300 text-teal-950'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={prep.assigned}
                      onChange={() => togglePreparationItem(currentCase.id, prep.id)}
                      className="mt-0.5 w-4 h-4 rounded text-teal-600 focus:ring-teal-500 cursor-pointer"
                    />
                    <div>
                      <div className="text-xs font-bold">{prep.label}</div>
                      <div className="text-[10px] text-slate-500 font-medium mt-0.5">
                        {prep.department} • Trigger: {prep.ruleTrigger}
                      </div>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {/* HOSPITAL ACTIONS */}
            <div className="bg-white rounded-3xl p-5 shadow-md border border-slate-200">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-3">
                <h3 className="text-sm font-black uppercase tracking-wider text-[#0A1628] flex items-center gap-2">
                  <MessageSquare className="w-4 h-4 text-teal-600" />
                  Direct Ambulance Communication & Directives
                </h3>
                <span className="text-[11px] text-slate-400 font-medium">Reaches ambulance in real-time</span>
              </div>

              <div className="flex flex-wrap gap-2 mb-3">
                {quickReplies.map((qr, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={isSubmittingAction}
                    onClick={() => handleQuickReply(qr.text)}
                    className="px-3 py-2 bg-slate-100 hover:bg-teal-50 hover:border-teal-300 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 transition active:scale-95 cursor-pointer disabled:opacity-50"
                  >
                    "{qr.label}"
                  </button>
                ))}
              </div>

              <form onSubmit={handleCustomReplySubmit} className="flex gap-2">
                <input
                  type="text"
                  value={customReply}
                  onChange={(e) => setCustomReply(e.target.value)}
                  placeholder="Type specific directive or clarification to ambulance paramedic..."
                  className="flex-1 px-4 py-2.5 text-xs rounded-xl border border-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-500 bg-slate-50 text-slate-900 placeholder:text-slate-400 font-medium"
                />
                <button
                  type="submit"
                  disabled={!customReply.trim() || isSubmittingAction}
                  className="px-4 py-2.5 bg-[#0A1628] hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition disabled:opacity-40 cursor-pointer shadow-sm"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Reply</span>
                </button>
              </form>

              {currentCase.hospitalReplies && currentCase.hospitalReplies.length > 0 && (
                <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                    Sent Hospital Replies:
                  </span>
                  {currentCase.hospitalReplies.map((r) => (
                    <div key={r.id} className="text-xs bg-teal-50 border border-teal-200 rounded-xl p-2.5 text-teal-900 flex items-center justify-between">
                      <span className="font-semibold">"{r.message}"</span>
                      <span className="text-[10px] text-teal-700 font-mono">
                        {new Date(r.timestamp).toLocaleTimeString()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </main>
        ) : (
          <div className="lg:col-span-8 flex flex-col items-center justify-center p-12 bg-white rounded-3xl border border-slate-200 text-center">
            <Hospital className="w-12 h-12 text-slate-300 mb-3" />
            <h3 className="text-base font-bold text-slate-700">No Inbound Emergency Selected</h3>
            <p className="text-xs text-slate-400 mt-1">Select an incoming ambulance from the fleet list on the left.</p>
          </div>
        )}
      </div>
    </div>
  );
};
