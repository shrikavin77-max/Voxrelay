import React from 'react';
import { useHandover } from '../../context/HandoverContext';
import {
  Ambulance,
  Hospital,
  Sparkles,
  CheckCircle2,
  ExternalLink,
  RotateCcw,
  WifiOff,
  FlaskConical,
  Radio,
} from 'lucide-react';
import type { AppRoute } from '../../context/HandoverContext';

export const AppNavigation: React.FC = () => {
  const {
    currentRoute,
    navigateTo,
    isOffline,
    toggleOfflineSimulation,
    outboxItems,
    connectionState,
    resetAll,
  } = useHandover();

  const routes: { id: AppRoute; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'paramedic', label: 'Paramedic (/paramedic)', icon: Ambulance },
    { id: 'hospital', label: 'Hospital (/hospital)', icon: Hospital },
    { id: 'test-speech', label: 'Tamil Voice Lab (/test-speech)', icon: FlaskConical },
    { id: 'demo', label: '14-Step Demo (/demo)', icon: Sparkles },
    { id: 'tests', label: 'Acceptance Tests (/tests)', icon: CheckCircle2 },
  ];

  const handleOpenSecondaryWindow = (targetRoute: AppRoute) => {
    if (typeof window !== 'undefined') {
      const basePath = ((import.meta as any).env?.BASE_URL || '/').replace(/\/$/, '');
      const url = `${window.location.origin}${basePath}/${targetRoute}`;
      window.open(url, '_blank', 'width=900,height=800,menubar=no,toolbar=no');
    }
  };

  return (
    <nav aria-label="Main Navigation" className="bg-[#0A1628] text-white border-b border-slate-800 sticky top-0 z-50 backdrop-blur-md shadow-md select-none">
      <div className="max-w-7xl mx-auto px-4 py-2.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
        {/* Brand identity */}
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-teal-500/20 border border-teal-400/40 flex items-center justify-center text-teal-300 font-black text-sm shadow-sm tracking-tight">
            108
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-black tracking-tight text-white">
                VOXRELAY
              </h1>
              <span className="text-[10px] font-black uppercase tracking-wider text-teal-300 bg-teal-950 px-2 py-0.5 rounded-full border border-teal-600/50">
                108 HANDOVER
              </span>
            </div>
            <p className="text-[11px] text-slate-300 font-medium">
              Speak once. Deliver a verified handover.
            </p>
          </div>
        </div>

        {/* Independent Route Switcher */}
        <div className="flex items-center gap-1 bg-slate-900/90 p-1 rounded-2xl border border-slate-800 self-start md:self-auto overflow-x-auto max-w-full">
          {routes.map((r) => {
            const Icon = r.icon;
            const isActive = currentRoute === r.id;

            return (
              <button
                key={r.id}
                type="button"
                onClick={() => navigateTo(r.id)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{r.label}</span>
              </button>
            );
          })}
        </div>

        {/* Global Utility Controls: Multi-Window Launcher & Network dead-zone toggle */}
        <div className="flex items-center gap-2 self-start md:self-auto">
          {/* Quick Dual-Window Cross-Sync Opener */}
          {currentRoute === 'paramedic' ? (
            <button
              type="button"
              onClick={() => handleOpenSecondaryWindow('hospital')}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition cursor-pointer"
              title="Open Hospital Console in a new window for true cross-device WebSocket sync"
            >
              <ExternalLink className="w-3.5 h-3.5 text-teal-400" />
              <span>Hospital Window</span>
            </button>
          ) : currentRoute === 'hospital' ? (
            <button
              type="button"
              onClick={() => handleOpenSecondaryWindow('paramedic')}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white border border-slate-700 transition cursor-pointer"
              title="Open Paramedic Mobile in a new window for true cross-device WebSocket sync"
            >
              <ExternalLink className="w-3.5 h-3.5 text-teal-400" />
              <span>Paramedic Window</span>
            </button>
          ) : null}

          {/* Network offline simulation toggle */}
          <button
            type="button"
            onClick={() => toggleOfflineSimulation(!isOffline)}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-bold transition border cursor-pointer ${
              isOffline || connectionState === 'OFFLINE_SIMULATED'
                ? 'bg-amber-950/80 border-amber-500 text-amber-300 animate-pulse'
                : connectionState === 'CONNECTED'
                ? 'bg-slate-800/80 border-slate-700 text-teal-300 hover:bg-slate-800'
                : 'bg-rose-950 border-rose-500 text-rose-300'
            }`}
            title="Toggle offline dead-zone to test durable outbox and auto-sync"
          >
            {isOffline || connectionState === 'OFFLINE_SIMULATED' ? (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-400" />
                <span>DEAD-ZONE ({outboxItems.length})</span>
              </>
            ) : connectionState === 'CONNECTED' ? (
              <>
                <Radio className="w-3.5 h-3.5 text-teal-400 animate-pulse" />
                <span>LIVE HUB</span>
              </>
            ) : (
              <span>{connectionState}</span>
            )}
          </button>

          {/* Reset prototype button */}
          <button
            type="button"
            onClick={resetAll}
            className="p-1.5 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-slate-200 border border-slate-700 transition cursor-pointer"
            title="Reset prototype state and cache"
          >
            <RotateCcw className="w-4 h-4" />
          </button>
        </div>
      </div>
    </nav>
  );
};
