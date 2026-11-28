import React from 'react';
import type { HandoverReport, ReportUpdateEntry, HospitalReply } from '../../types/handover';
import {
  Ambulance,
  Hospital,
  Heart,
  Activity,
  CheckCircle2,
  Clock,
  Play,
  Pause,
  Stethoscope,
  Sparkles,
} from 'lucide-react';

interface PatientHandoverTimelineProps {
  report: HandoverReport;
  compact?: boolean;
  onPlayAudio?: () => void;
  isPlayingAudio?: boolean;
}

interface TimelineItem {
  id: string;
  epochMs: number;
  timestamp: string;
  type: 'INITIAL_REPORT' | 'UPDATE' | 'HOSPITAL_ACK' | 'HOSPITAL_DIRECTIVE';
  category?: 'vitals' | 'treatment' | 'condition' | 'eta' | 'general';
  title: string;
  text: string;
  actor: string;
  badge?: string;
  vitals?: {
    bp?: string | null;
    pulse?: number | null;
    spo2?: number | null;
    eta?: number | null;
  };
  audioUrl?: string;
}

export const PatientHandoverTimeline: React.FC<PatientHandoverTimelineProps> = ({
  report,
  compact = false,
  onPlayAudio,
  isPlayingAudio = false,
}) => {
  // Aggregate all timeline entries chronologically
  const items: TimelineItem[] = [];

  // 1. Initial Scene Dispatch
  items.push({
    id: 'initial_dispatch',
    epochMs: new Date(report.createdAt).getTime(),
    timestamp: report.createdAt,
    type: 'INITIAL_REPORT',
    category: 'condition',
    title: 'Initial Emergency Handover',
    text: report.originalReport,
    actor: report.paramedicName || 'Ambulance Paramedic',
    badge: report.priority,
    vitals: {
      bp: report.fields?.bp?.value,
      pulse: report.fields?.pulse?.value,
      spo2: report.fields?.spo2?.value,
      eta: report.fields?.etaMinutes?.value,
    },
    audioUrl: report.audioUrl,
  });

  // 2. Subsequent Focused Updates
  if (report.updatesList && report.updatesList.length > 0) {
    report.updatesList.forEach((upd: ReportUpdateEntry) => {
      items.push({
        id: upd.id,
        epochMs: new Date(upd.timestamp).getTime(),
        timestamp: upd.timestamp,
        type: 'UPDATE',
        category: upd.category || 'general',
        title:
          upd.category === 'vitals'
            ? 'Focused Vital Signs Update'
            : upd.category === 'treatment'
            ? 'Pre-Hospital Treatment Update'
            : upd.category === 'condition'
            ? 'Patient Status / Trauma Update'
            : upd.category === 'eta'
            ? 'Transport & ETA Update'
            : 'En-Route Handover Update',
        text: upd.text,
        actor: 'Ambulance Paramedic',
      });
    });
  }

  // 3. Hospital Acknowledgment
  if (report.acknowledgedAt) {
    items.push({
      id: 'hospital_ack',
      epochMs: new Date(report.acknowledgedAt).getTime(),
      timestamp: report.acknowledgedAt,
      type: 'HOSPITAL_ACK',
      title: 'ER Command Acknowledgment',
      text: 'Receiving trauma team confirmed patient handover receipt and placed emergency resources on standby.',
      actor: report.acknowledgedBy || 'Apex Level-1 Trauma ER',
    });
  }

  // 4. Hospital Replies / Directives
  if (report.hospitalReplies && report.hospitalReplies.length > 0) {
    report.hospitalReplies.forEach((rep: HospitalReply) => {
      items.push({
        id: rep.id,
        epochMs: new Date(rep.timestamp).getTime(),
        timestamp: rep.timestamp,
        type: 'HOSPITAL_DIRECTIVE',
        category: 'general',
        title: 'Trauma Bay Pre-Arrival Directive',
        text: rep.message,
        actor: rep.acknowledgedBy || 'Trauma Bay Lead Physician',
        badge: rep.category?.toUpperCase(),
      });
    });
  }

  // Sort strictly chronological
  items.sort((a, b) => a.epochMs - b.epochMs);

  const getEventIcon = (item: TimelineItem) => {
    switch (item.type) {
      case 'INITIAL_REPORT':
        return <Ambulance className="w-4 h-4 text-teal-600" />;
      case 'HOSPITAL_ACK':
        return <CheckCircle2 className="w-4 h-4 text-emerald-600" />;
      case 'HOSPITAL_DIRECTIVE':
        return <Hospital className="w-4 h-4 text-indigo-600" />;
      case 'UPDATE':
        if (item.category === 'vitals') return <Heart className="w-4 h-4 text-rose-600" />;
        if (item.category === 'treatment') return <Stethoscope className="w-4 h-4 text-sky-600" />;
        if (item.category === 'eta') return <Clock className="w-4 h-4 text-amber-600" />;
        return <Activity className="w-4 h-4 text-teal-600" />;
      default:
        return <Activity className="w-4 h-4 text-slate-500" />;
    }
  };

  const getEventBorderClass = (item: TimelineItem) => {
    switch (item.type) {
      case 'INITIAL_REPORT':
        return 'border-teal-300 bg-teal-50/40';
      case 'HOSPITAL_ACK':
        return 'border-emerald-300 bg-emerald-50/50';
      case 'HOSPITAL_DIRECTIVE':
        return 'border-indigo-300 bg-indigo-50/50';
      case 'UPDATE':
        if (item.category === 'vitals') return 'border-rose-200 bg-rose-50/40';
        if (item.category === 'treatment') return 'border-sky-200 bg-sky-50/40';
        if (item.category === 'eta') return 'border-amber-200 bg-amber-50/40';
        return 'border-slate-200 bg-slate-50/60';
    }
  };

  return (
    <div className="w-full">
      <div className="flex items-center justify-between pb-2 mb-3 border-b border-slate-200/80">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-teal-600" />
          <h4 className="text-xs font-black uppercase tracking-wider text-[#0A1628]">
            Continuous Patient Handover Timeline
          </h4>
        </div>
        <span className="text-[10px] font-bold text-slate-400 font-mono">
          {items.length} Event{items.length === 1 ? '' : 's'} Recorded
        </span>
      </div>

      <div className="relative pl-6 space-y-4 before:absolute before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
        {items.map((item, idx) => {
          const isLatest = idx === items.length - 1;
          const formattedTime = new Date(item.timestamp).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });

          return (
            <div key={item.id} className="relative group">
              {/* Timeline Node Dot */}
              <div
                className={`absolute -left-6 top-1.5 w-5 h-5 rounded-full border-2 bg-white flex items-center justify-center shadow-xs transition-transform group-hover:scale-110 ${
                  item.type === 'INITIAL_REPORT'
                    ? 'border-teal-500'
                    : item.type === 'HOSPITAL_ACK'
                    ? 'border-emerald-500'
                    : item.type === 'HOSPITAL_DIRECTIVE'
                    ? 'border-indigo-500'
                    : 'border-slate-400'
                }`}
              >
                {getEventIcon(item)}
              </div>

              {/* Event Card */}
              <div
                className={`p-3 rounded-2xl border text-xs transition shadow-xs ${getEventBorderClass(
                  item
                )} ${isLatest ? 'ring-2 ring-teal-500/20 shadow-sm' : ''}`}
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-slate-900">{item.title}</span>
                    {item.badge && (
                      <span
                        className={`text-[9px] font-black px-1.5 py-0.2 rounded-full uppercase ${
                          item.badge === 'CRITICAL'
                            ? 'bg-rose-100 text-rose-800 border border-rose-300'
                            : item.badge === 'URGENT'
                            ? 'bg-amber-100 text-amber-800 border border-amber-300'
                            : 'bg-teal-100 text-teal-800 border border-teal-300'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-mono text-slate-500 font-medium">
                    {formattedTime}
                  </span>
                </div>

                <p className="text-slate-800 leading-relaxed font-sans whitespace-pre-wrap font-medium">
                  "{item.text}"
                </p>

                {/* Initial baseline vitals badges */}
                {item.vitals && (item.vitals.bp || item.vitals.pulse || item.vitals.spo2) && !compact && (
                  <div className="flex flex-wrap gap-1.5 mt-2 pt-2 border-t border-slate-200/60 text-[11px]">
                    {item.vitals.bp && (
                      <span className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 font-bold text-slate-800">
                        BP: {item.vitals.bp} mmHg
                      </span>
                    )}
                    {item.vitals.pulse && (
                      <span className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 font-bold text-slate-800">
                        Pulse: {item.vitals.pulse} bpm
                      </span>
                    )}
                    {item.vitals.spo2 && (
                      <span className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 font-bold text-slate-800">
                        SpO2: {item.vitals.spo2}%
                      </span>
                    )}
                    {item.vitals.eta && (
                      <span className="px-2 py-0.5 rounded-lg bg-white border border-slate-200 font-bold text-teal-700">
                        ETA: {item.vitals.eta} min
                      </span>
                    )}
                  </div>
                )}

                {/* Audio playback option for initial voice note */}
                {item.audioUrl && onPlayAudio && (
                  <div className="mt-2 pt-2 border-t border-slate-200/60 flex items-center justify-between">
                    <button
                      type="button"
                      onClick={onPlayAudio}
                      className="inline-flex items-center gap-1.5 text-[11px] font-bold text-teal-700 hover:text-teal-900 bg-teal-100/70 hover:bg-teal-100 px-2.5 py-1 rounded-xl transition cursor-pointer"
                    >
                      {isPlayingAudio ? (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          <span>Pause Voice Dispatch</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 ml-0.5" />
                          <span>Play Paramedic Audio</span>
                        </>
                      )}
                    </button>
                    <span className="text-[10px] text-teal-800 font-mono font-medium">
                      Audio Dispatch Preserved
                    </span>
                  </div>
                )}

                <div className="text-[10px] text-slate-400 mt-1.5 flex items-center justify-between">
                  <span>Logged by: {item.actor}</span>
                  {isLatest && (
                    <span className="text-teal-600 font-bold flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-teal-500 animate-ping" />
                      Latest Update
                    </span>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
