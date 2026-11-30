/**
 * Web Audio API & MediaRecorder Engine for Sanjeevani-108.
 * Captures real microphone audio, checks device availability & secure-context requirements,
 * prevents duplicate concurrent recordings, measures real-time frequency data,
 * verifies non-silent audio energy, and exports reliable PCM WAV audio (with WebM fallback).
 */

import type { SpeechError } from './types';

export interface CapturedAudioResult {
  blob: Blob;
  url: string;
  duration: number;
  mimeType: string;
  peakAmplitude?: number;
  rmsAmplitude?: number;
  isSilent?: boolean;
  isLowLevel?: boolean;
  micLabel?: string;
}

export interface MicDiagnosticResult {
  ok: boolean;
  micLabel: string;
  permissionStatus: 'granted' | 'denied' | 'prompt' | 'unknown';
  peak: number;
  rms: number;
  isSilent: boolean;
  isLowLevel: boolean;
  message: string;
}

export class AudioRecorderService {
  private mediaStream: MediaStream | null = null;
  private mediaRecorder: MediaRecorder | null = null;
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private audioChunks: Blob[] = [];
  private isRecording = false;
  private isStarting = false;
  private startTimeMs = 0;
  private durationInterval: number | null = null;
  private durationSeconds = 0;
  private volumeInterval: number | null = null;
  private dataArray: Uint8Array<ArrayBuffer> | null = null;
  private lastCapturedAudio: CapturedAudioResult | null = null;
  private selectedDeviceId: string | null = null;
  private activeDeviceLabel = '';

  public setSelectedDeviceId(deviceId: string | null): void {
    this.selectedDeviceId = deviceId && deviceId.trim() && deviceId !== 'default' ? deviceId : null;
  }

  public getSelectedDeviceId(): string | null {
    return this.selectedDeviceId;
  }

  public getActiveDeviceLabel(): string {
    return this.activeDeviceLabel;
  }

  private buildAudioConstraints(includeExactDevice = true): MediaTrackConstraints {
    // Disable echoCancellation and WebRTC noiseSuppression so quiet microphones retain natural voice gain
    const constraints: MediaTrackConstraints = {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: true,
    };
    if (includeExactDevice && this.selectedDeviceId && this.selectedDeviceId !== 'default') {
      constraints.deviceId = { exact: this.selectedDeviceId };
    }
    return constraints;
  }

  private async acquireAudioStream(): Promise<MediaStream> {
    const constraints = this.buildAudioConstraints(true);
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: constraints });
    } catch (err: any) {
      const errName = err?.name || '';
      const isUnavailableSelectedDevice =
        errName === 'OverconstrainedError' ||
        errName === 'NotFoundError' ||
        errName === 'DevicesNotFoundError' ||
        errName === 'AbortError';
      if (isUnavailableSelectedDevice && this.selectedDeviceId) {
        this.selectedDeviceId = null;
        return await navigator.mediaDevices.getUserMedia({
          audio: this.buildAudioConstraints(false),
        });
      }
      throw err;
    }
  }

  public async getPermissionStatus(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
      return 'unknown';
    }
    try {
      const res = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      return (res.state as 'granted' | 'denied' | 'prompt') || 'unknown';
    } catch {
      return 'unknown';
    }
  }

  public async enumerateAudioInputDevices(): Promise<MediaDeviceInfo[]> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      return [];
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      return devices.filter((d) => d.kind === 'audioinput');
    } catch {
      return [];
    }
  }

  /**
   * Captures a short live sample directly from the selected microphone and computes real PCM
   * peak and RMS levels so quiet hardware or silent virtual devices can be diagnosed accurately
   * without faking mic activity.
   */
  public async runMicrophoneDiagnostic(durationMs = 1200): Promise<MicDiagnosticResult> {
    if (this.isRecording || this.isStarting) {
      return {
        ok: true,
        micLabel: this.activeDeviceLabel || 'Recording in progress',
        permissionStatus: 'granted',
        peak: 0,
        rms: 0,
        isSilent: false,
        isLowLevel: false,
        message: 'Stop active recording before running standalone mic diagnostic.',
      };
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return {
        ok: false,
        micLabel: 'Unavailable',
        permissionStatus: 'unknown',
        peak: 0,
        rms: 0,
        isSilent: true,
        isLowLevel: false,
        message: 'getUserMedia is not supported in this browser or non-HTTPS origin.',
      };
    }

    let testStream: MediaStream | null = null;
    let testCtx: AudioContext | null = null;
    try {
      testStream = await this.acquireAudioStream();

      const track = testStream.getAudioTracks()[0];
      if (!track) {
        throw new Error('No active microphone audio track available.');
      }
      const micLabel = track.label || 'Default Microphone';
      this.activeDeviceLabel = micLabel;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      testCtx = new AudioCtx();
      if (testCtx.state === 'suspended') {
        await testCtx.resume();
      }

      const source = testCtx.createMediaStreamSource(testStream);
      const analyser = testCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);

      const samples = new Float32Array(analyser.fftSize);
      let peak = 0;
      let rmsSum = 0;
      let frames = 0;
      const startedAt = Date.now();

      await new Promise<void>((resolve) => {
        const poll = () => {
          analyser.getFloatTimeDomainData(samples);
          let sumSq = 0;
          for (let i = 0; i < samples.length; i++) {
            const abs = Math.abs(samples[i]);
            if (abs > peak) peak = abs;
            sumSq += samples[i] * samples[i];
          }
          rmsSum += Math.sqrt(sumSq / samples.length);
          frames++;
          if (Date.now() - startedAt >= durationMs) {
            resolve();
          } else {
            window.setTimeout(poll, 80);
          }
        };
        poll();
      });

      const avgRms = frames > 0 ? rmsSum / frames : 0;
      const isSilent = peak < 0.0005 && avgRms < 0.0001;
      const isLowLevel = !isSilent && peak < 0.03;
      const perm = await this.getPermissionStatus();

      let message = `Voice/ambient signal verified on "${micLabel}" (peak=${peak.toFixed(4)}, rms=${avgRms.toFixed(4)}).`;
      if (isSilent) {
        message = `"${micLabel}" returned pure digital silence (peak=0.0000). Check system/browser mic privacy or mute settings, or pick another microphone.`;
      } else if (isLowLevel) {
        message = `Low input signal on "${micLabel}" (peak=${peak.toFixed(4)}) — safe gain normalization will boost playback automatically.`;
      }

      return {
        ok: !isSilent,
        micLabel,
        permissionStatus: perm === 'unknown' ? 'granted' : perm,
        peak: Number(peak.toFixed(5)),
        rms: Number(avgRms.toFixed(5)),
        isSilent,
        isLowLevel,
        message,
      };
    } catch (err: any) {
      const perm = await this.getPermissionStatus();
      return {
        ok: false,
        micLabel: this.activeDeviceLabel || 'Unknown',
        permissionStatus: perm,
        peak: 0,
        rms: 0,
        isSilent: true,
        isLowLevel: false,
        message: err?.message || 'Could not access microphone.',
      };
    } finally {
      if (testStream) {
        testStream.getTracks().forEach((t) => t.stop());
      }
      if (testCtx && testCtx.state !== 'closed') {
        testCtx.close().catch(() => {});
      }
    }
  }

  public getDurationSeconds(): number {
    return this.durationSeconds;
  }

  public getIsRecording(): boolean {
    return this.isRecording || this.isStarting;
  }

  public getLastCapturedAudio(): CapturedAudioResult | null {
    return this.lastCapturedAudio;
  }

  public clearLastCapturedAudio(): void {
    if (this.lastCapturedAudio?.url) {
      try {
        URL.revokeObjectURL(this.lastCapturedAudio.url);
      } catch {
        // ignore
      }
    }
    this.lastCapturedAudio = null;
  }

  public getWaveformData(): Uint8Array | null {
    if (!this.analyser || !this.dataArray || !this.isRecording) {
      return null;
    }
    this.analyser.getByteFrequencyData(this.dataArray);
    return this.dataArray;
  }

  public selectSupportedMimeType(): string {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return '';
    }
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
      'audio/mp4',
    ];
    for (const candidate of candidates) {
      if (MediaRecorder.isTypeSupported(candidate)) {
        return candidate;
      }
    }
    return '';
  }

  /**
   * Decodes captured MediaRecorder Blob via Web Audio API, measures real PCM energy
   * (to detect muted/silent input), safely normalizes quiet speech without clipping,
   * and encodes standard 16-bit PCM WAV so <audio> always has exact duration and instant seeking.
   */
  private async finalizeCapturedBlob(
    rawBlob: Blob,
    fallbackDuration: number,
    rawMimeType: string
  ): Promise<CapturedAudioResult> {
    if (typeof window === 'undefined') {
      const url = URL.createObjectURL(rawBlob);
      return {
        blob: rawBlob,
        url,
        duration: fallbackDuration,
        mimeType: rawMimeType,
        micLabel: this.activeDeviceLabel || undefined,
      };
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;

    if (!AudioCtx) {
      const url = URL.createObjectURL(rawBlob);
      return {
        blob: rawBlob,
        url,
        duration: fallbackDuration,
        mimeType: rawMimeType,
        micLabel: this.activeDeviceLabel || undefined,
      };
    }

    let decodeCtx: AudioContext | null = null;
    try {
      decodeCtx = new AudioCtx();
      const arrayBuf = await rawBlob.arrayBuffer();
      const decoded = await decodeCtx.decodeAudioData(arrayBuf);
      const length = decoded.length;
      const numChannels = decoded.numberOfChannels;
      const sampleRate = decoded.sampleRate;

      if (length === 0 || numChannels === 0) {
        const url = URL.createObjectURL(rawBlob);
        return {
          blob: rawBlob,
          url,
          duration: fallbackDuration,
          mimeType: rawMimeType,
          peakAmplitude: 0,
          rmsAmplitude: 0,
          isSilent: true,
          micLabel: this.activeDeviceLabel || undefined,
        };
      }

      // Mix down to mono Float32 samples
      const mono = new Float32Array(length);
      for (let c = 0; c < numChannels; c++) {
        const chData = decoded.getChannelData(c);
        for (let i = 0; i < length; i++) {
          mono[i] += chData[i] / numChannels;
        }
      }

      // Measure real peak & RMS amplitude before any gain adjustment
      let maxAmp = 0;
      let sumSq = 0;
      for (let i = 0; i < length; i++) {
        const abs = Math.abs(mono[i]);
        if (abs > maxAmp) maxAmp = abs;
        sumSq += mono[i] * mono[i];
      }
      const rmsAmp = Math.sqrt(sumSq / length);
      // Separate pure digital silence (muted/dead virtual mic) from quiet hardware laptop mics
      const isSilent = maxAmp < 0.0005 && rmsAmp < 0.0001;
      const isLowLevel = !isSilent && maxAmp < 0.03;

      // Apply safe gain boost for quiet laptop speech without distorting or amplifying digital zero
      const gain = !isSilent && maxAmp < 0.45 ? Math.min(12.0, 0.80 / maxAmp) : 1.0;

      // Encode standard 16-bit PCM RIFF/WAVE
      const wavBuffer = new ArrayBuffer(44 + length * 2);
      const view = new DataView(wavBuffer);
      const writeAscii = (offset: number, str: string) => {
        for (let i = 0; i < str.length; i++) {
          view.setUint8(offset + i, str.charCodeAt(i));
        }
      };

      writeAscii(0, 'RIFF');
      view.setUint32(4, 36 + length * 2, true);
      writeAscii(8, 'WAVE');
      writeAscii(12, 'fmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true); // PCM
      view.setUint16(22, 1, true); // Mono
      view.setUint32(24, sampleRate, true);
      view.setUint32(28, sampleRate * 2, true);
      view.setUint16(32, 2, true);
      view.setUint16(34, 16, true);
      writeAscii(36, 'data');
      view.setUint32(40, length * 2, true);

      for (let i = 0; i < length; i++) {
        const scaled = Math.max(-1, Math.min(1, mono[i] * gain));
        view.setInt16(44 + i * 2, scaled < 0 ? scaled * 0x8000 : scaled * 0x7fff, true);
      }

      const wavBlob = new Blob([wavBuffer], { type: 'audio/wav' });
      const url = URL.createObjectURL(wavBlob);
      const actualDuration = Math.max(1, Math.round(decoded.duration || fallbackDuration));

      return {
        blob: wavBlob,
        url,
        duration: actualDuration,
        mimeType: 'audio/wav',
        peakAmplitude: maxAmp,
        rmsAmplitude: rmsAmp,
        isSilent,
        isLowLevel,
        micLabel: this.activeDeviceLabel || undefined,
      };
    } catch (err) {
      console.warn('[AudioRecorderService] Could not decode/normalize to WAV, preserving original blob:', err);
      const url = URL.createObjectURL(rawBlob);
      return {
        blob: rawBlob,
        url,
        duration: fallbackDuration,
        mimeType: rawMimeType,
        micLabel: this.activeDeviceLabel || undefined,
      };
    } finally {
      if (decodeCtx && decodeCtx.state !== 'closed') {
        decodeCtx.close().catch(() => {});
      }
    }
  }

  public async startRecording(callbacks: {
    onVolumeChange?: (vol: number) => void;
    onDurationTick?: (sec: number) => void;
    onError?: (err: SpeechError) => void;
  }): Promise<boolean> {
    if (this.isRecording || this.isStarting) {
      return false;
    }

    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      callbacks.onError?.({
        type: 'not-allowed',
        message: 'Microphone access requires HTTPS or localhost.',
        suggestion: 'Open the app over https:// or http://localhost (browser blocks microphone on plain HTTP LAN IPs).',
      });
      return false;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      callbacks.onError?.({
        type: 'service-unavailable',
        message: 'Microphone recording (MediaRecorder) is not supported in this browser.',
        suggestion: 'Please use Google Chrome or Microsoft Edge, or enter the report manually below.',
      });
      return false;
    }

    this.isStarting = true;

    try {
      if (typeof navigator.mediaDevices.enumerateDevices === 'function') {
        try {
          const devices = await navigator.mediaDevices.enumerateDevices();
          const audioInputs = devices.filter((d) => d.kind === 'audioinput');
          if (devices.length > 0 && audioInputs.length === 0) {
            this.isStarting = false;
            callbacks.onError?.({
              type: 'service-unavailable',
              message: 'No microphone input device detected.',
              suggestion: 'Connect a microphone or headset and try again, or use manual typing.',
            });
            return false;
          }
        } catch {
          // Proceed to getUserMedia if enumerateDevices is restricted pre-permission
        }
      }

      this.mediaStream = await this.acquireAudioStream();

      const activeTrack = this.mediaStream.getAudioTracks()[0];
      if (!activeTrack) {
        throw new Error('No active microphone audio track available.');
      }
      this.activeDeviceLabel = activeTrack.label || 'Default Microphone';

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioContext = new AudioCtx();
      if (this.audioContext.state === 'suspended') {
        await this.audioContext.resume();
      }

      const source = this.audioContext.createMediaStreamSource(this.mediaStream);

      const highpass = this.audioContext.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 120;

      const lowpass = this.audioContext.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.value = 3400;

      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.8;

      source.connect(highpass);
      highpass.connect(lowpass);
      lowpass.connect(this.analyser);

      const bufferLength = this.analyser.frequencyBinCount;
      this.dataArray = new Uint8Array(bufferLength);

      this.volumeInterval = window.setInterval(() => {
        if (!this.analyser || !this.dataArray) return;
        this.analyser.getByteFrequencyData(this.dataArray);
        let sum = 0;
        for (let i = 0; i < this.dataArray.length; i++) {
          sum += this.dataArray[i];
        }
        const avg = sum / this.dataArray.length;
        const volume = Math.min(100, Math.round((avg / 255) * 100));
        callbacks.onVolumeChange?.(volume);
      }, 80);

      this.audioChunks = [];
      const mimeType = this.selectSupportedMimeType();
      const recorderOptions = mimeType ? { mimeType } : undefined;
      this.mediaRecorder = new MediaRecorder(this.mediaStream, recorderOptions);

      this.mediaRecorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          this.audioChunks.push(event.data);
        }
      };

      this.mediaRecorder.onerror = (ev: any) => {
        callbacks.onError?.({
          type: 'unknown',
          message: `Audio recording error: ${ev?.error?.message || 'MediaRecorder interrupted'}`,
          suggestion: 'Try recording again or use manual typing.',
          originalError: ev,
        });
      };

      this.mediaRecorder.start(250);
      this.isRecording = true;
      this.isStarting = false;
      this.startTimeMs = Date.now();
      this.durationSeconds = 0;

      this.durationInterval = window.setInterval(() => {
        this.durationSeconds = Math.max(0, Math.floor((Date.now() - this.startTimeMs) / 1000));
        callbacks.onDurationTick?.(this.durationSeconds);
      }, 500);

      return true;
    } catch (err: any) {
      this.cleanup();
      const errName = err?.name || '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
        callbacks.onError?.({
          type: 'not-allowed',
          message: 'Microphone permission was denied or blocked.',
          suggestion: 'Click the lock/mic icon in Chrome or Edge address bar to allow microphone access, then try again.',
          originalError: err,
        });
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError' || errName === 'OverconstrainedError') {
        callbacks.onError?.({
          type: 'service-unavailable',
          message: 'Selected or default microphone device is unavailable.',
          suggestion: 'Connect a microphone or headset, select System Default Microphone, or use manual emergency typing.',
          originalError: err,
        });
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        callbacks.onError?.({
          type: 'service-unavailable',
          message: 'Microphone hardware is busy or in use by another application.',
          suggestion: 'Close other apps using the microphone and try again.',
          originalError: err,
        });
      } else {
        callbacks.onError?.({
          type: 'service-unavailable',
          message: err?.message || 'Failed to initialize microphone recording.',
          suggestion: 'Check microphone connection or use manual emergency typing.',
          originalError: err,
        });
      }
      return false;
    }
  }

  public async stopRecording(): Promise<CapturedAudioResult | null> {
    this.isStarting = false;
    if (!this.isRecording) return this.lastCapturedAudio;

    const elapsedSec = this.startTimeMs > 0 ? (Date.now() - this.startTimeMs) / 1000 : this.durationSeconds;
    const duration = Math.max(1, Math.round(elapsedSec));

    return new Promise((resolve) => {
      let resolved = false;
      const finish = (result: CapturedAudioResult | null) => {
        if (resolved) return;
        resolved = true;
        this.cleanup();
        resolve(result);
      };

      if (!this.mediaRecorder || this.mediaRecorder.state === 'inactive') {
        finish(this.lastCapturedAudio);
        return;
      }

      const safetyTimer = window.setTimeout(async () => {
        if (this.audioChunks.length > 0) {
          const fallbackMime = this.mediaRecorder?.mimeType || 'audio/webm';
          const rawBlob = new Blob(this.audioChunks, { type: fallbackMime });
          if (rawBlob.size > 0) {
            this.clearLastCapturedAudio();
            this.lastCapturedAudio = await this.finalizeCapturedBlob(rawBlob, duration, fallbackMime);
            finish(this.lastCapturedAudio);
            return;
          }
        }
        finish(null);
      }, 2500);

      this.mediaRecorder.onstop = async () => {
        clearTimeout(safetyTimer);
        const mimeType = this.mediaRecorder?.mimeType || 'audio/webm';
        const rawBlob = new Blob(this.audioChunks, { type: mimeType });
        if (rawBlob.size === 0) {
          finish(null);
          return;
        }
        this.clearLastCapturedAudio();
        this.lastCapturedAudio = await this.finalizeCapturedBlob(rawBlob, duration, mimeType);
        finish(this.lastCapturedAudio);
      };

      try {
        if (this.mediaRecorder.state === 'recording') {
          this.mediaRecorder.requestData();
        }
        this.mediaRecorder.stop();
      } catch {
        clearTimeout(safetyTimer);
        finish(this.lastCapturedAudio);
      }
    });
  }

  public cancelRecording(): void {
    this.isStarting = false;
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.cleanup();
  }

  private cleanup() {
    this.isRecording = false;
    this.isStarting = false;
    if (this.durationInterval !== null) {
      clearInterval(this.durationInterval);
      this.durationInterval = null;
    }
    if (this.volumeInterval !== null) {
      clearInterval(this.volumeInterval);
      this.volumeInterval = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }
    if (this.audioContext && this.audioContext.state !== 'closed') {
      this.audioContext.close().catch(() => {});
      this.audioContext = null;
    }
    this.analyser = null;
    this.dataArray = null;
    this.mediaRecorder = null;
  }
}

export const audioRecorder = new AudioRecorderService();
