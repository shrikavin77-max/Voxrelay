import React, { useEffect, useRef } from 'react';
import { speechManager } from '../../services/speech/SpeechManager';

interface LiveWaveformVisualizerProps {
  isRecording: boolean;
  durationSeconds: number;
  volume: number;
}

export const LiveWaveformVisualizer: React.FC<LiveWaveformVisualizerProps> = ({
  isRecording,
  durationSeconds,
  volume,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameId = useRef<number | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let phase = 0;

    const render = () => {
      const width = canvas.width;
      const height = canvas.height;
      ctx.clearRect(0, 0, width, height);

      if (!isRecording) {
        // Flat baseline with subtle idle pulse
        ctx.beginPath();
        ctx.strokeStyle = '#94A3B8';
        ctx.lineWidth = 2;
        ctx.moveTo(0, height / 2);
        ctx.lineTo(width, height / 2);
        ctx.stroke();
        return;
      }

      // Live waveform rendering
      const waveformData = speechManager.getWaveformData();
      const numBars = 36;
      const barWidth = Math.floor(width / numBars) - 2;

      ctx.fillStyle = '#0D9488'; // Teal-600

      if (waveformData && waveformData.length > 0) {
        for (let i = 0; i < numBars; i++) {
          const dataIdx = Math.floor((i / numBars) * waveformData.length);
          const rawVal = waveformData[dataIdx] || 0;
          // Scale bar height to canvas
          const barHeight = Math.max(4, Math.round((rawVal / 255) * (height - 8)));
          const x = i * (barWidth + 2) + 2;
          const y = (height - barHeight) / 2;

          // Glowing rounded bar
          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, 3);
          ctx.fill();
        }
      } else {
        // Fallback synthetic wave based on volume level & time
        phase += 0.15;
        const normVol = Math.max(0.15, volume / 100);

        for (let i = 0; i < numBars; i++) {
          const sinFactor = Math.sin(phase + i * 0.35);
          const barHeight = Math.max(4, Math.round(normVol * (height - 6) * Math.abs(sinFactor)));
          const x = i * (barWidth + 2) + 2;
          const y = (height - barHeight) / 2;

          ctx.beginPath();
          ctx.roundRect(x, y, barWidth, barHeight, 3);
          ctx.fill();
        }
      }

      animFrameId.current = requestAnimationFrame(render);
    };

    render();

    return () => {
      if (animFrameId.current !== null) {
        cancelAnimationFrame(animFrameId.current);
      }
    };
  }, [isRecording, volume]);

  const formatDuration = (sec: number): string => {
    const mins = Math.floor(sec / 60);
    const secs = sec % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="w-full flex flex-col items-center justify-center my-1 select-none">
      <div className="flex items-center justify-between w-full max-w-xs mb-1 px-1">
        <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
          <span
            className={`w-2 h-2 rounded-full ${
              isRecording ? 'bg-rose-500 animate-ping' : 'bg-slate-300'
            }`}
          />
          {isRecording ? 'Live Microphone Audio' : 'Audio Input Standby'}
        </span>

        {isRecording && (
          <span className="text-[11px] font-mono font-black text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-200">
            REC {formatDuration(durationSeconds)}
          </span>
        )}
      </div>

      <div className="w-full max-w-xs h-12 bg-slate-50 border border-slate-200 rounded-2xl flex items-center justify-center px-2 shadow-inner overflow-hidden">
        <canvas
          ref={canvasRef}
          width={300}
          height={44}
          className="w-full h-full"
        />
      </div>
    </div>
  );
};
