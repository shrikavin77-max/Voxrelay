import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { HandoverProvider, useHandover } from './context/HandoverContext';
import { AppNavigation } from './components/Common/AppNavigation';
import { ParamedicEmergencyView } from './components/ParamedicView/ParamedicEmergencyView';
import { HospitalReceivingView } from './components/HospitalDashboard/HospitalReceivingView';
import { SpeechTestBench } from './components/SpeechTestBench/SpeechTestBench';
import { DemonstrationView } from './components/Demo/DemonstrationView';
import { AcceptanceTestRunner } from './components/AcceptanceTests/AcceptanceTestRunner';
import { HeartPulse, AlertTriangle, X } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[VOXRELAY] UI Render Error:', error, info);
  }

  private handleResetAndReload = () => {
    try {
      localStorage.removeItem('sanjeevani_hospital_cases');
      localStorage.removeItem('sanjeevani_active_paramedic_report');
      localStorage.removeItem('voxrelay_durable_outbox');
    } catch {
      // ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white rounded-2xl border-2 border-rose-300 shadow-lg p-5 space-y-3">
            <div className="flex items-center gap-2 text-rose-700 font-black text-sm uppercase">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span>VOXRELAY Recovery Mode</span>
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              The interface encountered a startup error ({this.state.message}). Resetting cached browser state will restore the application.
            </p>
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="w-full py-2.5 px-4 rounded-xl bg-[#0A1628] hover:bg-slate-800 text-white text-xs font-bold cursor-pointer"
            >
              Reset Cached State &amp; Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const AppContent: React.FC = () => {
  const { currentRoute, backendError, dismissBackendError } = useHandover();

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-800 flex flex-col font-sans selection:bg-teal-500 selection:text-white">
      {/* Top Application Navigation & Multi-Route Switcher */}
      <AppNavigation />

      {backendError && (
        <div
          role="status"
          className="max-w-7xl w-full mx-auto px-4 pt-3"
        >
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs font-semibold flex items-center justify-between gap-2 shadow-xs">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>{backendError}</span>
            </div>
            <button
              type="button"
              onClick={dismissBackendError}
              aria-label="Dismiss backend connection notice"
              className="p-1 rounded-lg hover:bg-amber-200 text-amber-800 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Screen Router */}
      <main className="flex-1 p-2 sm:p-4 flex flex-col justify-start">
        {currentRoute === 'paramedic' && (
          <div className="w-full flex-1 flex flex-col justify-center items-center py-2">
            <ParamedicEmergencyView />
          </div>
        )}

        {currentRoute === 'hospital' && (
          <div className="w-full flex-1 py-2">
            <HospitalReceivingView />
          </div>
        )}

        {currentRoute === 'test-speech' && (
          <div className="w-full flex-1 py-2">
            <SpeechTestBench />
          </div>
        )}

        {currentRoute === 'demo' && (
          <div className="w-full flex-1 py-2">
            <DemonstrationView />
          </div>
        )}

        {currentRoute === 'tests' && (
          <div className="w-full flex-1 py-2">
            <AcceptanceTestRunner />
          </div>
        )}
      </main>

      {/* Hospital Protocol Minimal Footer */}
      <footer className="bg-[#0A1628] border-t border-slate-800 py-3 px-4 text-center text-xs text-slate-400 select-none">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-slate-300">
            <HeartPulse className="w-4 h-4 text-rose-500" />
            <span className="font-bold text-white">VOXRELAY</span>
            <span className="text-slate-400">• "Speak once. Deliver a verified handover."</span>
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-400 font-mono">
            <span className="text-teal-400 font-bold">FastAPI + WebSocket Hub</span>
            <span>•</span>
            <span>Durable Client Outbox</span>
            <span>•</span>
            <span>SQLite Persisted Fleet</span>
          </div>
        </div>
      </footer>
    </div>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <HandoverProvider>
        <AppContent />
      </HandoverProvider>
    </AppErrorBoundary>
  );
}
