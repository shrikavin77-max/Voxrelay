import React, { useRef, useState, useEffect, useId } from 'react';
import { Play, Pause, RotateCcw, Volume2, Trash2, AlertCircle } from 'lucide-react';

const STOP_ALL_PLAYBACK_EVENT = 'voxrelay-stop-all-playback';
const PLAYBACK_CHANNEL_NAME = 'voxrelay-audio-exclusivity';

function broadcastCrossTabStop(senderId?: string): void {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  try {
    const ch = new BroadcastChannel(PLAYBACK_CHANNEL_NAME);
    ch.postMessage({ type: 'STOP_OTHER_PLAYERS', senderId: senderId || 'external' });
    ch.close();
  } catch {
    // Ignore BroadcastChannel errors in restricted contexts
  }
}

export function stopAllAudioPlayback(exceptEl?: HTMLAudioElement | null, senderId?: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STOP_ALL_PLAYBACK_EVENT, { detail: { except: exceptEl || null } }));
    broadcastCrossTabStop(senderId);
  }
}

interface AudioPlaybackBarProps {
  src: string;
  title: string;
  subtitle?: string;
  knownDurationSeconds?: number;
  badgeText?: string;
  onDelete?: () => void;
  onPlayStateChange?: (playing: boolean) => void;
}

const formatTime = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const whole = Math.floor(sec);
  const mins = Math.floor(whole / 60);
  const secs = whole % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
};

const AudioPlaybackBarInner: React.FC<AudioPlaybackBarProps> = ({
  src,
  title,
  subtitle,
  knownDurationSeconds,
  badgeText,
  onDelete,
  onPlayStateChange,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const playerId = useId();
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(knownDurationSeconds || 0);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    const el = audioRef.current;
    const pauseSelf = () => {
      if (el) {
        el.pause();
        setIsPlaying(false);
        onPlayStateChange?.(false);
      }
    };
    const handleStopAll = (ev: Event) => {
      const except = (ev as CustomEvent)?.detail?.except;
      if (el && el !== except) {
        pauseSelf();
      }
    };
    window.addEventListener(STOP_ALL_PLAYBACK_EVENT, handleStopAll);

    let bc: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        bc = new BroadcastChannel(PLAYBACK_CHANNEL_NAME);
        bc.onmessage = (ev) => {
          if (ev?.data?.type === 'STOP_OTHER_PLAYERS' && ev.data.senderId !== playerId) {
            pauseSelf();
          }
        };
      } catch {
        bc = null;
      }
    }

    return () => {
      window.removeEventListener(STOP_ALL_PLAYBACK_EVENT, handleStopAll);
      if (bc) bc.close();
      if (el) {
        el.pause();
        el.currentTime = 0;
      }
    };
  }, [onPlayStateChange, playerId]);

  const effectiveDuration =
    Number.isFinite(duration) && duration > 0 ? duration : knownDurationSeconds || 0;
  const maxSlider = effectiveDuration > 0 ? effectiveDuration : 1;

  const startPlayback = async (el: HTMLAudioElement) => {
    if (!src) {
      throw new Error('No recorded audio source is attached.');
    }
    if (el.error) {
      throw new Error('Audio stream could not be decoded or is unavailable.');
    }
    stopAllAudioPlayback(el, playerId);
    el.loop = false;
    el.muted = false;
    el.volume = 1.0;
    await el.play();
    setIsPlaying(true);
    onPlayStateChange?.(true);
  };

  const handleTogglePlay = async () => {
    const el = audioRef.current;
    if (!el) return;
    setPlaybackError(null);

    if (isPlaying) {
      el.pause();
      setIsPlaying(false);
      onPlayStateChange?.(false);
    } else {
      try {
        if (el.ended || (effectiveDuration > 0 && el.currentTime >= effectiveDuration - 0.05)) {
          el.currentTime = 0;
          setCurrentTime(0);
        }
        await startPlayback(el);
      } catch (err: any) {
        setIsPlaying(false);
        onPlayStateChange?.(false);
        setPlaybackError(
          err?.message || 'Playback was blocked or failed. Click Play again or check browser audio output.'
        );
      }
    }
  };

  const handleReplay = async () => {
    const el = audioRef.current;
    if (!el) return;
    setPlaybackError(null);
    try {
      el.pause();
      el.currentTime = 0;
      setCurrentTime(0);
      await startPlayback(el);
    } catch (err: any) {
      setIsPlaying(false);
      onPlayStateChange?.(false);
      setPlaybackError(err?.message || 'Could not replay audio.');
    }
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const el = audioRef.current;
    if (!el) return;
    const nextTime = parseFloat(e.target.value);
    if (Number.isFinite(nextTime)) {
      el.currentTime = nextTime;
      setCurrentTime(nextTime);
    }
  };

  return (
    <div className="w-full p-3 rounded-2xl bg-teal-50 border-2 border-teal-300 shadow-sm">
      <audio
        ref={audioRef}
        src={src}
        preload="metadata"
        autoPlay={false}
        loop={false}
        onLoadedMetadata={() => {
          const el = audioRef.current;
          if (!el) return;
          el.muted = false;
          el.volume = 1.0;
          if (Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          } else if (knownDurationSeconds && knownDurationSeconds > 0) {
            setDuration(knownDurationSeconds);
          }
        }}
        onDurationChange={() => {
          const el = audioRef.current;
          if (el && Number.isFinite(el.duration) && el.duration > 0) {
            setDuration(el.duration);
          }
        }}
        onTimeUpdate={() => {
          const el = audioRef.current;
          if (el) {
            setCurrentTime(el.currentTime);
          }
        }}
        onEnded={() => {
          setIsPlaying(false);
          onPlayStateChange?.(false);
        }}
        onPause={() => {
          setIsPlaying(false);
          onPlayStateChange?.(false);
        }}
        onPlay={() => {
          setIsPlaying(true);
          onPlayStateChange?.(true);
        }}
        onError={() => {
          setIsPlaying(false);
          onPlayStateChange?.(false);
          setPlaybackError('Audio stream unavailable or unsupported format.');
        }}
        style={{ position: 'absolute', width: 0, height: 0, opacity: 0, pointerEvents: 'none' }}
      />

      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={handleTogglePlay}
            aria-label={isPlaying ? 'Pause audio' : 'Play audio'}
            className="w-9 h-9 rounded-xl bg-teal-600 hover:bg-teal-700 text-white flex items-center justify-center transition shadow-sm active:scale-95 cursor-pointer shrink-0"
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>

          <button
            type="button"
            onClick={handleReplay}
            aria-label="Replay audio from start"
            className="w-8 h-8 rounded-xl bg-white hover:bg-teal-100 text-teal-800 border border-teal-300 flex items-center justify-center transition cursor-pointer shrink-0"
            title="Replay from start"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <div className="min-w-0">
            <div className="text-xs font-black text-teal-950 flex items-center gap-1.5 truncate">
              <Volume2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
              <span className="truncate">{title}</span>
            </div>
            {subtitle && (
              <span className="text-[10px] text-teal-800 font-medium block truncate">{subtitle}</span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {badgeText && (
            <span className="text-[10px] font-mono font-bold bg-teal-100 text-teal-900 px-2 py-0.5 rounded-lg border border-teal-300">
              {badgeText}
            </span>
          )}
          {onDelete &&
            (confirmDelete ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDelete(false);
                    onDelete();
                  }}
                  className="px-2 py-1 text-[10px] font-black bg-rose-600 text-white rounded-lg hover:bg-rose-700 cursor-pointer"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-1.5 py-1 text-[10px] font-bold text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="p-1.5 text-slate-500 hover:text-rose-600 rounded-lg hover:bg-rose-100 transition cursor-pointer"
                title="Discard Voice Note"
                aria-label="Discard Voice Note"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            ))}
        </div>
      </div>

      <div className="flex items-center gap-2">
        <span className="text-[10px] font-mono font-bold text-teal-900 w-10 text-left shrink-0">
          {formatTime(currentTime)}
        </span>
        <input
          type="range"
          min={0}
          max={maxSlider}
          step={0.1}
          value={Math.min(currentTime, maxSlider)}
          onChange={handleSeek}
          aria-label="Audio playback progress"
          className="flex-1 h-1.5 bg-teal-200 rounded-lg appearance-none cursor-pointer accent-teal-600"
        />
        <span className="text-[10px] font-mono font-bold text-teal-900 w-10 text-right shrink-0">
          {formatTime(effectiveDuration)}
        </span>
      </div>

      {playbackError && (
        <div className="mt-1.5 text-[11px] text-rose-800 bg-rose-100 border border-rose-300 rounded-lg px-2 py-1 flex items-center gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{playbackError}</span>
        </div>
      )}
    </div>
  );
};

export const AudioPlaybackBar: React.FC<AudioPlaybackBarProps> = (props) => (
  <AudioPlaybackBarInner key={props.src} {...props} />
);
