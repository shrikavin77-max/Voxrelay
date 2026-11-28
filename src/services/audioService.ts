/**
 * Audio feedback controller for VOXRELAY.
 * Strict Silent Mode is enabled so page loads, navigation, microphone start/stop,
 * incoming reports, and WebSocket events NEVER produce automatic beeps, alerts, or loops.
 */

class SoundEffectsService {
  private readonly silentMode = true;

  public isSilentMode(): boolean {
    return this.silentMode;
  }

  public isAlertPlaying(): boolean {
    return false;
  }

  playMicClick() {
    // Disabled in strict silent mode
  }

  playMicRelease() {
    // Disabled in strict silent mode
  }

  playConfirmChime() {
    // Disabled in strict silent mode
  }

  playSuccessChime() {
    // Disabled in strict silent mode
  }

  playSendWhoosh() {
    // Disabled in strict silent mode
  }

  playUpdateChime() {
    // Disabled in strict silent mode
  }

  playAlertBeep() {
    // Disabled in strict silent mode
  }

  playHospitalAlert(_loop = false, onAutoStop?: () => void) {
    onAutoStop?.();
  }

  stopHospitalAlert() {
    // Disabled in strict silent mode
  }
}

export const soundService = new SoundEffectsService();
