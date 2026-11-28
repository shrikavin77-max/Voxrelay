/**
 * Offline Queue & Auto-Reconnection Engine for Sanjeevani-108.
 * Allows paramedics to record and confirm reports even in remote / zero-connectivity areas.
 * Automatically synchronizes with the hospital upon reconnect.
 */

import type { HandoverReport } from '../types/handover';

export interface QueuedItem {
  id: string;
  report: HandoverReport;
  queuedAt: string;
  retryCount: number;
}

type QueueListener = (items: QueuedItem[]) => void;

class OfflineQueueService {
  private queueKey = 'sanjeevani_offline_queue';
  private listeners: Set<QueueListener> = new Set();
  private isSimulatedOffline = false;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => this.handleNetworkRestore());
    }
  }

  public isOnline(): boolean {
    if (this.isSimulatedOffline) return false;
    return typeof navigator !== 'undefined' ? navigator.onLine : true;
  }

  public setSimulatedOffline(offline: boolean, onSyncTrigger?: () => void) {
    const wasOffline = !this.isOnline();
    this.isSimulatedOffline = offline;
    const isNowOnline = this.isOnline();

    if (wasOffline && isNowOnline) {
      this.handleNetworkRestore(onSyncTrigger);
    }
  }

  public getQueue(): QueuedItem[] {
    try {
      const raw = localStorage.getItem(this.queueKey);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  private saveQueue(queue: QueuedItem[]) {
    try {
      localStorage.setItem(this.queueKey, JSON.stringify(queue));
      this.notify(queue);
    } catch {
      // storage exception
    }
  }

  public enqueue(report: HandoverReport): QueuedItem {
    const queue = this.getQueue();
    const item: QueuedItem = {
      id: 'queue_' + Date.now(),
      report: {
        ...report,
        status: 'QUEUED_OFFLINE',
      },
      queuedAt: new Date().toISOString(),
      retryCount: 0,
    };

    queue.push(item);
    this.saveQueue(queue);
    return item;
  }

  public dequeue(id: string): void {
    const queue = this.getQueue().filter(q => q.id !== id);
    this.saveQueue(queue);
  }

  public clearQueue(): void {
    this.saveQueue([]);
  }

  public subscribe(listener: QueueListener): () => void {
    this.listeners.add(listener);
    listener(this.getQueue());
    return () => this.listeners.delete(listener);
  }

  private notify(queue: QueuedItem[]) {
    this.listeners.forEach(fn => fn(queue));
  }

  private handleNetworkRestore(callback?: () => void) {
    const queue = this.getQueue();
    if (queue.length > 0) {
      callback?.();
    }
  }
}

export const offlineQueue = new OfflineQueueService();
