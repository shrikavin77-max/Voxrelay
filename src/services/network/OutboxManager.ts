/**
 * Durable Client-Side Outbox Manager for VOXRELAY.
 * Queues emergency reports (and links IndexedDB-persisted audio blobs) during offline dead-zones
 * or failed uploads. Prevents duplicate entries via clientMessageId and automatically syncs on reconnect.
 */

import type { HandoverReport } from '../../types/handover';
import type { OutboxItem } from './types';
import type { NetworkManager } from './NetworkManager';
import { audioStorageQueue } from '../speech/AudioStorageQueue.ts';

type OutboxListener = (items: OutboxItem[]) => void;

class OutboxManager {
  private storageKey = 'voxrelay_durable_outbox';
  private listeners: Set<OutboxListener> = new Set();
  private isSyncing = false;

  public getQueue(): OutboxItem[] {
    if (typeof window === 'undefined') return [];
    try {
      const raw = localStorage.getItem(this.storageKey);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && typeof item === 'object' && item.report && item.clientMessageId);
    } catch {
      return [];
    }
  }

  private saveQueue(queue: OutboxItem[]) {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(queue));
      this.notify(queue);
    } catch (e) {
      console.warn('[VOXRELAY Outbox] Storage write error:', e);
    }
  }

  public enqueue(report: HandoverReport, audioBlob?: Blob | null): OutboxItem {
    const queue = this.getQueue();
    const clientMsgId =
      report.clientMessageId ||
      (typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : 'msg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 7));

    // Prevent duplicate outbox entries for the same clientMessageId
    const existing = queue.find((q) => q.clientMessageId === clientMsgId);
    if (existing) {
      return existing;
    }

    // Persist audio blob in IndexedDB so it survives browser reload
    if (audioBlob && audioBlob.size > 0) {
      audioStorageQueue
        .enqueue(audioBlob, report.audioDurationSeconds || 1, report.speechLanguage || 'ta-IN', report.id, {
          clientMessageId: clientMsgId,
          kind: 'outbox_attachment',
        })
        .catch((err) => console.warn('[VOXRELAY Outbox] Failed to save audio to IndexedDB:', err));
    }

    const item: OutboxItem = {
      id: 'outbox_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6),
      clientMessageId: clientMsgId,
      report: {
        ...report,
        clientMessageId: clientMsgId,
        status: 'QUEUED',
      },
      queuedAt: new Date().toISOString(),
      retryCount: 0,
      deliveryState: 'QUEUED',
      hasAudioAttachment: !!(audioBlob && audioBlob.size > 0),
    };

    queue.push(item);
    this.saveQueue(queue);
    return item;
  }

  public dequeue(id: string): void {
    const queue = this.getQueue().filter((item) => item.id !== id);
    this.saveQueue(queue);
  }

  public clear(): void {
    this.saveQueue([]);
  }

  public subscribe(listener: OutboxListener): () => void {
    this.listeners.add(listener);
    listener(this.getQueue());
    return () => this.listeners.delete(listener);
  }

  private notify(queue: OutboxItem[]) {
    this.listeners.forEach((fn) => {
      try {
        fn(queue);
      } catch (e) {
        console.error('[VOXRELAY Outbox] Error in listener:', e);
      }
    });
  }

  /**
   * Flushes all queued/failed items to the server, including IndexedDB-persisted audio blobs.
   */
  public async flush(
    network: NetworkManager
  ): Promise<{ synced: number; failed: number; syncedReports: HandoverReport[] }> {
    if (this.isSyncing) return { synced: 0, failed: 0, syncedReports: [] };
    const queue = this.getQueue();
    if (queue.length === 0) return { synced: 0, failed: 0, syncedReports: [] };

    if (network.getConnectionState() === 'OFFLINE_SIMULATED' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return { synced: 0, failed: queue.length, syncedReports: [] };
    }

    this.isSyncing = true;

    // Mark all items UPLOADING while in flight
    this.saveQueue(queue.map((item) => ({ ...item, deliveryState: 'UPLOADING' })));

    let synced = 0;
    let failed = 0;
    const syncedReports: HandoverReport[] = [];
    const remaining: OutboxItem[] = [];

    try {
      for (const item of queue) {
        try {
          // Retrieve persisted audio blob from IndexedDB if one was attached
          let audioBlob: Blob | null = null;
          let audioRecId: string | null = null;
          try {
            const attachedRec = await audioStorageQueue.getByClientMessageId(item.clientMessageId);
            if (attachedRec && attachedRec.blob && attachedRec.blob.size > 0) {
              audioBlob = attachedRec.blob;
              audioRecId = attachedRec.id;
            }
          } catch {
            // proceed with text sync even if IndexedDB read fails
          }

          const res = await network.submitReport(item.report, audioBlob);
          synced++;
          syncedReports.push(res.report);

          if (audioRecId && !res.audioUploadError) {
            await audioStorageQueue.updateStatus(audioRecId, 'completed', {
              reportId: res.report.id,
            });
          }
        } catch (itemErr: any) {
          failed++;
          remaining.push({
            ...item,
            retryCount: item.retryCount + 1,
            deliveryState: 'FAILED',
            lastError: itemErr?.message || 'Sync failed',
          });
        }
      }

      this.saveQueue(remaining);
    } finally {
      this.isSyncing = false;
    }

    return { synced, failed, syncedReports };
  }
}

export const outboxManager = new OutboxManager();
