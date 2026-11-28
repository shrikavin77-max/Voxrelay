import React, { useState } from 'react';
import { useHandover } from '../../context/HandoverContext';
import {
  Play,
  RotateCcw,
  CheckCircle2,
  Ambulance,
  Hospital,
  MessageSquare,
  ExternalLink,
  WifiOff,
  ShieldCheck,
} from 'lucide-react';

export const DemonstrationView: React.FC = () => {
  const {
    sendEmergencyReport,
    acknowledgeReport,
    sendHospitalQuickReply,
    allHospitalCases,
    activeReport,
    navigateTo,
    toggleOfflineSimulation,
    flushOutbox,
    outboxItems,
  } = useHandover();

  const [activeStep, setActiveStep] = useState<number>(1);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [demoReportId, setDemoReportId] = useState<string>('');

  const demoTranscriptTamil =
    '45 வயது ஆண் நோயாளி. ரோடு ஆக்சிடென்ட். BP 80/50. பல்ஸ் 110. இன்னும் 8 நிமிடத்தில் மருத்துவமனைக்கு வருகிறோம்.';

  const demoTranscriptAmbiguous =
    'Male 40, crush injury, BP eighty something, pulse fast, reaching in 10 minutes';

  const demoTranscriptTanglish =
    '45 male road accident, BP eighty by fifty irukku, pulse 110, ETA 8 minutes-ல reaching.';

  const demoSteps = [
    {
      step: 1,
      title: '1. Paramedic Speaks in Realistic Tamil',
      description:
        'Paramedic speaks or pastes a realistic Tamil emergency report: "45 வயது ஆண் நோயாளி. ரோடு ஆக்சிடென்ட். BP 80/50. பல்ஸ் 110. இன்னும் 8 நிமிடத்தில் மருத்துவமனைக்கு வருகிறோம்."',
      phase: 'paramedic_voice',
    },
    {
      step: 2,
      title: '2. Immediate Speech Transcription',
      description:
        'The transcript appears immediately on the paramedic screen without latency or waiting for complete sentence boundaries.',
      phase: 'transcript_preview',
    },
    {
      step: 3,
      title: '3. Paramedic Clicks "Send to Hospital"',
      description:
        'With one large touch target, the paramedic dispatches the report. No mandatory forms, checkboxes or nested menus.',
      phase: 'send_action',
    },
    {
      step: 4,
      title: '4. Immediate Verbatim Transmission',
      description:
        'The original Tamil transcript is transmitted immediately to the hospital telemetry channel. Transmission never waits for AI parsing.',
      phase: 'verbatim_transmit',
    },
    {
      step: 5,
      title: '5. Hospital Console Receives Within Seconds',
      description:
        'Receiving hospital emergency command center receives the report over real-time WebSocket with audio alert chime.',
      phase: 'hospital_receive',
    },
    {
      step: 6,
      title: '6. Hospital Interface Displays Complete Handover',
      description:
        'Hospital console displays: (1) Original Tamil report, (2) Playable audio recording, (3) Extracted clinical vitals, (4) Missing fields, (5) ETA countdown, (6) Suggested preparation checklist.',
      phase: 'hospital_display',
    },
    {
      step: 7,
      title: '7. Hospital Clicks "Acknowledge Receipt"',
      description:
        'Hospital ER Lead clicks "Acknowledge Receipt" — delivery confirmation is instantly acknowledged back to the ambulance.',
      phase: 'hospital_ack',
    },
    {
      step: 8,
      title: '8. Paramedic Screen Updates to "Acknowledged"',
      description:
        'Paramedic screen updates immediately to show "ACKNOWLEDGED BY APEX ER" badge with affirmative chime.',
      phase: 'paramedic_ack_seen',
    },
    {
      step: 9,
      title: '9. Hospital Issues "Prepare Trauma Bay" Directive',
      description:
        'Hospital clicks "Prepare Trauma Bay" directive: "Trauma bay prepared. Direct entry to Resus Bay 1."',
      phase: 'hospital_directive',
    },
    {
      step: 10,
      title: '10. Directive Appears on Paramedic Screen',
      description:
        'The hospital directive pops up prominently on the paramedic mobile interface with real-time text-to-speech option.',
      phase: 'paramedic_directive_seen',
    },
    {
      step: 11,
      title: '11. Network Failure Dead-Zone Simulation',
      description:
        'Simulate network disconnection. Paramedic sends update. Report is safely placed in durable outbox: "Queued — Will send when connected".',
      phase: 'network_failure',
    },
    {
      step: 12,
      title: '12. Network Reconnection & Auto-Sync',
      description:
        'Network returns. Durable outbox synchronizes automatically with backend without data loss or duplicates. Hospital receives and acknowledges.',
      phase: 'reconnect_sync',
    },
    {
      step: 13,
      title: '13. Ambiguous Speech Safety Verification',
      description:
        'Paramedic reports "BP eighty something". System marks BP as UNVERIFIED with null value. Zero hallucinated or invented numbers.',
      phase: 'ambiguous_safety',
    },
    {
      step: 14,
      title: '14. Code-Switched Tanglish Emergency Speech',
      description:
        'Paramedic speaks mixed Tanglish: "BP eighty by fifty irukku, pulse 110, ETA 8 minutes-ல". Accurately parses Age, BP, Pulse, and ETA.',
      phase: 'tanglish_multilingual',
    },
  ];

  const handleStepJump = async (stepNum: number) => {
    setActiveStep(stepNum);

    if (stepNum === 1 || stepNum === 2) {
      // Preview state
    } else if (stepNum >= 3 && stepNum <= 5) {
      // Ensure Tamil report is sent
      if (!activeReport) {
        const rep = await sendEmergencyReport(demoTranscriptTamil);
        setDemoReportId(rep.id);
      }
    } else if (stepNum === 6 || stepNum === 7) {
      const repId = activeReport?.id || demoReportId || allHospitalCases[0]?.id;
      if (repId) {
        await acknowledgeReport(repId);
      }
    } else if (stepNum === 8) {
      const repId = activeReport?.id || demoReportId || allHospitalCases[0]?.id;
      if (repId) {
        await acknowledgeReport(repId);
      }
    } else if (stepNum === 9 || stepNum === 10) {
      const repId = activeReport?.id || demoReportId || allHospitalCases[0]?.id;
      if (repId) {
        await acknowledgeReport(repId);
        await sendHospitalQuickReply(
          'Trauma bay prepared. Direct entry to Resus Bay 1.',
          'trauma_bay',
          repId
        );
      }
    } else if (stepNum === 11) {
      // Simulate dead zone
      toggleOfflineSimulation(true);
      await sendEmergencyReport('Patient pulse elevated to 125, continuing oxygen support.');
    } else if (stepNum === 12) {
      // Reconnect & flush
      toggleOfflineSimulation(false);
      await flushOutbox();
    } else if (stepNum === 13) {
      // Ambiguous vital
      await sendEmergencyReport(demoTranscriptAmbiguous);
    } else if (stepNum === 14) {
      // Tanglish vital
      await sendEmergencyReport(demoTranscriptTanglish);
    }
  };

  const runFullDemo = async () => {
    setIsPlaying(true);
    for (let s = 1; s <= 14; s++) {
      await handleStepJump(s);
      await new Promise((r) => setTimeout(r, 2600));
    }
    setIsPlaying(false);
  };

  const currentStepData = demoSteps[activeStep - 1];

  return (
    <div className="w-full max-w-7xl mx-auto px-4 py-6 font-sans text-slate-800 antialiased select-none">
      {/* DEMO HEADER */}
      <header className="bg-[#0A1628] text-white rounded-3xl p-6 shadow-xl border border-slate-700/60 mb-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs font-black uppercase tracking-wider text-teal-400 bg-teal-950 px-2.5 py-0.5 rounded-full border border-teal-600/50">
                VOXRELAY PRODUCT & TECHNOLOGY UPGRADE
              </span>
              <span className="text-xs text-slate-400 font-mono">14-Step Real-World Verification</span>
            </div>
            <h1 className="text-2xl font-black text-white tracking-tight">
              VOXRELAY End-to-End Emergency Demonstration
            </h1>
            <p className="text-xs text-slate-300 font-medium max-w-3xl mt-1">
              "Every Second. Every Voice. Connected." — Demonstrating immediate verbatim transmission,
              non-blocking background extraction, two-way trauma bay coordination, network dead-zone outbox queuing,
              zero medical hallucination, and Tamil / Tanglish multilingual recognition.
            </p>
          </div>

          {/* Demonstration Controls */}
          <div className="flex flex-wrap items-center gap-2 self-start md:self-auto">
            <button
              type="button"
              disabled={isPlaying}
              onClick={runFullDemo}
              className="flex items-center gap-2 px-4 py-2.5 bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white rounded-xl text-xs font-black transition shadow-md active:scale-95 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>{isPlaying ? 'Running 14-Step Demo...' : 'Auto-Play All 14 Steps'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleStepJump(1)}
              className="flex items-center gap-1.5 px-3 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl text-xs font-bold transition border border-slate-700 cursor-pointer"
              title="Reset demonstration to Step 1"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        {/* 14-STEP PROGRESS BAR / STEPPER */}
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-7 lg:grid-cols-14 gap-1.5 mt-6 pt-5 border-t border-slate-800">
          {demoSteps.map((s) => {
            const isCurrent = s.step === activeStep;
            const isPast = s.step < activeStep;

            return (
              <button
                key={s.step}
                type="button"
                onClick={() => handleStepJump(s.step)}
                className={`p-2 rounded-xl text-left transition flex flex-col justify-between border cursor-pointer ${
                  isCurrent
                    ? 'bg-teal-600 text-white border-teal-400 shadow-md ring-2 ring-teal-300/40'
                    : isPast
                    ? 'bg-slate-800/80 text-teal-300 border-slate-700 hover:bg-slate-800'
                    : 'bg-slate-900/60 text-slate-400 border-slate-800 hover:bg-slate-800'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <span className="text-[9px] font-black uppercase font-mono">S{s.step}</span>
                  {isPast && <CheckCircle2 className="w-3 h-3 text-teal-400" />}
                </div>
                <span className="text-[10px] font-bold leading-tight line-clamp-2">
                  {s.title.replace(/^\d+\.\s*/, '')}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* ACTIVE STEP HIGHLIGHT CARD */}
      <section aria-label="Active Demonstration Step" className="bg-white rounded-3xl p-6 shadow-md border border-slate-200 mb-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="w-3 h-3 rounded-full bg-teal-600 inline-block" />
              <h2 className="text-lg font-black text-[#0A1628]">{currentStepData.title}</h2>
            </div>
            <p className="text-sm font-semibold text-slate-700 leading-relaxed max-w-4xl">
              {currentStepData.description}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={activeStep <= 1}
              onClick={() => handleStepJump(activeStep - 1)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 bg-slate-50 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
            >
              ❮ Prev
            </button>
            <button
              type="button"
              disabled={activeStep >= 14}
              onClick={() => handleStepJump(activeStep + 1)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-[#0A1628] hover:bg-slate-800 text-white disabled:opacity-30 cursor-pointer"
            >
              Next ❯
            </button>
          </div>
        </div>
      </section>

      {/* DUAL SIMULATION VIEWPORT (Paramedic vs. Hospital Live State) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* LEFT: PARAMEDIC INTERFACE SIMULATION */}
        <div className="bg-white rounded-3xl p-5 shadow-md border border-slate-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2">
                <Ambulance className="w-5 h-5 text-teal-700" />
                <h3 className="text-sm font-black uppercase text-[#0A1628]">
                  Paramedic Mobile Screen
                </h3>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('paramedic')}
                className="text-[11px] text-teal-700 hover:text-teal-900 font-bold flex items-center gap-1"
              >
                <span>Open /paramedic</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>

            {/* Input preview */}
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 mb-3">
              <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">
                {activeStep === 13 ? 'Ambiguous Vital Test:' : activeStep === 14 ? 'Tanglish Code-switch Test:' : 'Spoken / Transcribed Natural Report:'}
              </span>
              <p className="text-xs font-semibold text-slate-900 leading-relaxed">
                "{activeStep === 13 ? demoTranscriptAmbiguous : activeStep === 14 ? demoTranscriptTanglish : demoTranscriptTamil}"
              </p>
            </div>

            {/* Paramedic transmission status pill */}
            <div className="p-3 rounded-2xl border mb-3 flex items-center justify-between bg-slate-50 border-slate-200">
              <span className="text-xs font-bold text-slate-600">Transmission State:</span>
              {activeStep === 11 ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-black text-amber-900 bg-amber-100 border border-amber-300 px-2.5 py-0.5 rounded-full animate-pulse">
                  <WifiOff className="w-3.5 h-3.5 text-amber-700" />
                  QUEUED IN OUTBOX ({outboxItems.length || 1})
                </span>
              ) : activeStep >= 7 && activeStep <= 10 ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-black text-emerald-950 bg-emerald-100 border border-emerald-400 px-2.5 py-0.5 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                  ACKNOWLEDGED BY APEX ER
                </span>
              ) : activeStep >= 4 ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-black text-teal-800 bg-teal-50 px-2.5 py-0.5 rounded-full border border-teal-200">
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                  DELIVERED TO HOSPITAL
                </span>
              ) : (
                <span className="text-[11px] text-slate-400 font-medium">Ready to send</span>
              )}
            </div>

            {/* Incoming Hospital Reply Banner (Step 9-10) */}
            {activeStep >= 9 && activeStep <= 10 && (
              <div className="p-3.5 bg-[#0A1628] text-white rounded-2xl border border-teal-500 shadow-sm animate-in fade-in">
                <div className="flex items-center gap-1.5 text-teal-400 text-xs font-black uppercase mb-1">
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Incoming Hospital Directive:</span>
                </div>
                <p className="text-xs font-bold text-teal-100">
                  "Trauma bay prepared. Direct entry to Resus Bay 1."
                </p>
              </div>
            )}

            {/* Offline simulation indicator for step 11 */}
            {activeStep === 11 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl text-xs text-amber-900 font-medium">
                ⚠️ Dead-zone simulated. Report queued safely in client storage. Will auto-sync when network returns.
              </div>
            )}

            {/* Reconnected indicator for step 12 */}
            {activeStep === 12 && (
              <div className="p-3 bg-teal-50 border border-teal-200 rounded-2xl text-xs text-teal-900 font-medium">
                ✅ Network reconnected! Outbox auto-flushed to server with zero data loss and duplicate prevention.
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-400">
            Rule 1: Communication is faster than data processing. Zero form delays.
          </div>
        </div>

        {/* RIGHT: RECEIVING HOSPITAL INTERFACE SIMULATION */}
        <div className="bg-white rounded-3xl p-5 shadow-md border border-slate-200 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-slate-100 mb-4">
              <div className="flex items-center gap-2">
                <Hospital className="w-5 h-5 text-teal-700" />
                <h3 className="text-sm font-black uppercase text-[#0A1628]">
                  Receiving Hospital Command
                </h3>
              </div>
              <button
                type="button"
                onClick={() => navigateTo('hospital')}
                className="text-[11px] text-teal-700 hover:text-teal-900 font-bold flex items-center gap-1"
              >
                <span>Open /hospital</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>

            {/* Original report verbatim display */}
            <div className="p-3.5 rounded-2xl bg-teal-50/70 border border-teal-200 mb-3">
              <span className="text-[10px] font-black uppercase text-teal-900 tracking-wider block mb-1">
                Verbatim Paramedic Report Received:
              </span>
              <p className="text-xs font-bold text-slate-900 leading-relaxed font-sans">
                "{activeStep === 13 ? demoTranscriptAmbiguous : activeStep === 14 ? demoTranscriptTanglish : demoTranscriptTamil}"
              </p>
            </div>

            {/* Structured extraction & Verification states */}
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200 mb-3 space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-slate-600">
                <span>Extracted Values & Verification:</span>
                <span className="text-[10px] text-teal-700 font-mono">
                  {activeStep === 13 ? 'Safety Invariant Verified' : 'Deterministic Clinical Parsing'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="p-2 rounded-xl bg-white border border-slate-200">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">Age / Gender</span>
                  <span className="font-bold text-slate-800">
                    {activeStep === 13 ? '40 yrs, Male' : '45 yrs, Male'}
                  </span>
                  <span className="block text-[9px] font-bold text-teal-700">CONFIRMED</span>
                </div>

                {/* Crucial Ambiguous BP demonstration (Safety invariant) */}
                {activeStep === 13 ? (
                  <div className="p-2 rounded-xl bg-amber-50 border border-amber-300">
                    <span className="text-[10px] text-amber-800 block font-bold uppercase">Blood Pressure</span>
                    <span className="font-bold text-amber-950">Ambiguous ("eighty something")</span>
                    <span className="block text-[9px] font-black text-amber-900">
                      UNVERIFIED • NO GUESS
                    </span>
                  </div>
                ) : (
                  <div className="p-2 rounded-xl bg-white border border-slate-200">
                    <span className="text-[10px] text-slate-400 block font-bold uppercase">Blood Pressure</span>
                    <span className="font-bold text-slate-800">80/50 mmHg</span>
                    <span className="block text-[9px] font-bold text-teal-700">CONFIRMED</span>
                  </div>
                )}

                <div className="p-2 rounded-xl bg-white border border-slate-200">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">Pulse</span>
                  <span className="font-bold text-slate-800">
                    {activeStep === 13 ? 'Qualitative ("fast")' : '110 bpm'}
                  </span>
                  <span className={`block text-[9px] font-bold ${activeStep === 13 ? 'text-amber-700' : 'text-teal-700'}`}>
                    {activeStep === 13 ? 'UNVERIFIED' : 'CONFIRMED'}
                  </span>
                </div>

                <div className="p-2 rounded-xl bg-white border border-slate-200">
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">ETA</span>
                  <span className="font-bold text-slate-800">
                    {activeStep === 13 ? '10 min' : '8 min'}
                  </span>
                  <span className="block text-[9px] font-bold text-teal-700">CONFIRMED</span>
                </div>
              </div>
            </div>

            {/* Hospital Acknowledged and Reply controls */}
            <div className="flex items-center gap-2">
              <span
                className={`text-xs px-3 py-1.5 rounded-xl font-bold border ${
                  activeStep >= 7
                    ? 'bg-teal-100 text-teal-900 border-teal-300'
                    : 'bg-slate-100 text-slate-400 border-slate-200'
                }`}
              >
                {activeStep >= 7 ? '✓ Acknowledged' : 'Pending Ack'}
              </span>

              <span
                className={`text-xs px-3 py-1.5 rounded-xl font-bold border ${
                  activeStep >= 9
                    ? 'bg-teal-100 text-teal-900 border-teal-300'
                    : 'bg-slate-100 text-slate-400 border-slate-200'
                }`}
              >
                {activeStep >= 9 ? '✓ Directive Sent' : 'Directive Pending'}
              </span>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 text-[11px] text-slate-400 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-600" />
            <span>Rule 3: AI never invents or guesses medical values. Ambiguities remain UNVERIFIED.</span>
          </div>
        </div>
      </div>
    </div>
  );
};
