/**
 * Multi-transport Realtime Sync Bus for Sanjeevani-108.
 * Supports BroadcastChannel, LocalStorage event fallback,
 * and multi-tab/multi-window synchronization between independent routes.
 */

export type SyncEventType =
  | 'REPORT_CREATED'
  | 'REPORT_DELIVERY_RECEIPT'
  | 'REPORT_FOLLOW_UP'
  | 'PARAMEDIC_UPDATE'
  | 'HOSPITAL_ACKNOWLEDGE'
  | 'HOSPITAL_QUICK_REPLY'
  | 'OFFLINE_SYNC_BURST'
  | 'RESET_STATE';

export interface SyncMessage {
  type: SyncEventType;
  payload: any;
  senderId: string;
  timestamp: string;
}

export type SyncListener = (message: SyncMessage) => void;

class RealtimeSyncService {
  private channelName = 'sanjeevani_108_realtime_channel';
  private broadcastChannel: BroadcastChannel | null = null;
  private listeners: Set<SyncListener> = new Set();
  private clientId: string;

  constructor() {
    this.clientId = 'client_' + Math.random().toString(36).substring(2, 9);
    this.initBroadcastChannel();
    this.initStorageFallback();
  }

  private initBroadcastChannel() {
    if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
      try {
        this.broadcastChannel = new BroadcastChannel(this.channelName);
        this.broadcastChannel.onmessage = (event) => {
          if (event.data && event.data.senderId !== this.clientId) {
            this.notifyListeners(event.data);
          }
        };
      } catch (e) {
        console.warn('BroadcastChannel initialization failed, relying on localStorage fallback', e);
      }
    }
  }

  private initStorageFallback() {
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === 'sanjeevani_sync_event' && e.newValue) {
          try {
            const data: SyncMessage = JSON.parse(e.newValue);
            if (data.senderId !== this.clientId) {
              this.notifyListeners(data);
            }
          } catch {
            // ignore malformed data
          }
        }
      });
    }
  }

  private notifyListeners(message: SyncMessage) {
    this.listeners.forEach((fn) => {
      try {
        fn(message);
      } catch (err) {
        console.error('Error in sync listener:', err);
      }
    });
  }

  public subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public broadcast(type: SyncEventType, payload: any) {
    const message: SyncMessage = {
      type,
      payload,
      senderId: this.clientId,
      timestamp: new Date().toISOString(),
    };

    // 1. Send via BroadcastChannel
    if (this.broadcastChannel) {
      try {
        this.broadcastChannel.postMessage(message);
      } catch (err) {
        console.warn('BroadcastChannel error, using storage fallback', err);
      }
    }

    // 2. Fallback via LocalStorage storage event
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('sanjeevani_sync_event', JSON.stringify(message));
      } catch {
        // Storage quota / private mode fallback
      }
    }
  }

  public getClientId(): string {
    return this.clientId;
  }
}

export const realtimeSync = new RealtimeSyncService();
