/**
 * Speech Recognition Adapter Facade for Sanjeevani-108.
 * Delegates to the unified SpeechManager and AudioRecorderService.
 */

import type { LanguageCode } from '../types/handover';
import { speechManager } from './speech/SpeechManager';
import { audioRecorder } from './speech/AudioRecorderService';
import type { SpeechRecognitionCallbacks as InternalCallbacks } from './speech/types';

export interface SpeechRecognitionCallbacks {
  onStart?: () => void;
  onInterimResult?: (transcript: string) => void;
  onFinalResult?: (transcript: string) => void;
  onVolumeChange?: (volume: number) => void;
  onError?: (error: string) => void;
  onEnd?: () => void;
}

class SpeechRecognitionFacade {
  public isSupported(): boolean {
    return speechManager.getActiveProvider().isSupported(speechManager.getCurrentLanguage());
  }

  public setLanguage(lang: LanguageCode) {
    speechManager.setLanguage(lang);
  }

  public getLanguage(): LanguageCode {
    return speechManager.getCurrentLanguage();
  }

  public isListeningNow(): boolean {
    return speechManager.getIsListening();
  }

  public startListening(callbacks: SpeechRecognitionCallbacks) {
    const internalCallbacks: InternalCallbacks = {
      onStart: callbacks.onStart,
      onInterimResult: (_chunk, fullCombined) => {
        callbacks.onInterimResult?.(fullCombined);
      },
      onFinalResult: callbacks.onFinalResult,
      onVolumeChange: callbacks.onVolumeChange,
      onError: (err) => {
        callbacks.onError?.(err.message);
      },
      onEnd: callbacks.onEnd,
    };

    speechManager
      .startListening(
        {
          language: speechManager.getCurrentLanguage(),
          enableTanglishPostProcessing: true,
        },
        internalCallbacks
      )
      .catch((e) => {
        callbacks.onError?.(e.message || 'Error starting speech');
      });
  }

  public async stopListening(): Promise<void> {
    await speechManager.stopListening();
  }

  public getAudioRecorder() {
    return audioRecorder;
  }
}

export const recognitionService = new SpeechRecognitionFacade();
