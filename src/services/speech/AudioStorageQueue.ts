/**
 * IndexedDB Offline Audio Queue for Sanjeevani-108.
 * Safely persists raw voice recordings (and pending outbox audio attachments) on the device.
 * Survives browser reloads, network dropouts, and speech API failures.
 */

import type { LanguageCode } from '../../types/handover';

export type AudioQueueStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface QueuedAudioRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  durationSeconds: number;
  createdAt: string;
  language: LanguageCode;
  status: AudioQueueStatus;
  retryCount: number;
  lastAttemptAt?: string;
  lastError?: string;
  transcript?: string;
  isSimulated?: boolean;
  reportId?: string;
  clientMessageId?: string;
  kind?: 'asr_audio' | 'outbox_attachment' | 'paramedic_draft';
}

const DB_NAME = 'sanjeevani_audio_db';
const DB_VERSION = 1;
const STORE_NAME = 'audio_queue';
const PARAMEDIC_DRAFT_ID = 'active_paramedic_draft';

class AudioStorageQueue {
  private dbPromise: Promise<IDBDatabase> | null = null;
  private listeners: Array<(records: QueuedAudioRecord[]) => void> = [];

  private getDb(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;

    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof window === 'undefined' || !window.indexedDB) {
        reject(new Error('IndexedDB not supported in this environment.'));
        return;
      }

      const request = window.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          store.createIndex('status', 'status', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };

      request.onsuccess = () => {
        resolve(request.result);
      };

      request.onerror = () => {
        reject(request.error || new Error('Failed to open IndexedDB'));
      };
    });

    return this.dbPromise;
  }

  public subscribe(listener: (records: QueuedAudioRecord[]) => void): () => void {
    this.listeners.push(listener);
    this.getAll().then((records) => listener(records)).catch(() => {});
    return () => {
      this.listeners = this.listeners.filter((l) => l !== listener);
    };
  }

  private notifyListeners() {
    this.getAll()
      .then((records) => {
        this.listeners.forEach((l) => {
          try {
            l(records);
          } catch (e) {
            console.error('[AudioStorageQueue] Listener error:', e);
          }
        });
      })
      .catch(() => {});
  }

  public async enqueue(
    blob: Blob,
    durationSeconds: number,
    language: LanguageCode,
    reportId?: string,
    extra?: { clientMessageId?: string; kind?: 'asr_audio' | 'outbox_attachment' }
  ): Promise<QueuedAudioRecord> {
    const db = await this.getDb();
    const id = `rec_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const record: QueuedAudioRecord = {
      id,
      blob,
      mimeType: blob.type || 'audio/webm',
      durationSeconds: Math.max(1, Math.round(durationSeconds)),
      createdAt: new Date().toISOString(),
      language,
      status: 'pending',
      retryCount: 0,
      reportId,
      clientMessageId: extra?.clientMessageId,
      kind: extra?.kind || 'asr_audio',
    };

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });

    this.notifyListeners();
    return record;
  }

  public async getAll(): Promise<QueuedAudioRecord[]> {
    try {
      const db = await this.getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          const list: QueuedAudioRecord[] = req.result || [];
          list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          resolve(list);
        };
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    }
  }

  public async getPending(): Promise<QueuedAudioRecord[]> {
    const all = await this.getAll();
    return all.filter((r) => r.status === 'pending' || r.status === 'failed');
  }

  public async getByClientMessageId(clientMessageId: string): Promise<QueuedAudioRecord | null> {
    const all = await this.getAll();
    return all.find((r) => r.clientMessageId === clientMessageId) || null;
  }

  public async getById(id: string): Promise<QueuedAudioRecord | null> {
    try {
      const db = await this.getDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  public async updateStatus(
    id: string,
    status: AudioQueueStatus,
    updates?: Partial<QueuedAudioRecord>
  ): Promise<void> {
    const db = await this.getDb();
    const existing = await this.getById(id);
    if (!existing) return;

    const updated: QueuedAudioRecord = {
      ...existing,
      ...updates,
      status,
      lastAttemptAt: new Date().toISOString(),
    };

    if (status === 'failed') {
      updated.retryCount = (existing.retryCount || 0) + 1;
    }

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(updated);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });

    this.notifyListeners();
  }

  public async delete(id: string): Promise<void> {
    try {
      const db = await this.getDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(id);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
      this.notifyListeners();
    } catch (e) {
      console.warn('[AudioStorageQueue] Failed to delete record:', e);
    }
  }

  public async clearCompleted(): Promise<void> {
    const all = await this.getAll();
    const completed = all.filter((r) => r.status === 'completed' && r.kind !== 'paramedic_draft');
    for (const rec of completed) {
      await this.delete(rec.id);
    }
  }

  public async saveParamedicDraft(
    blob: Blob,
    durationSeconds: number,
    language: LanguageCode,
    transcript?: string
  ): Promise<void> {
    const db = await this.getDb();
    const record: QueuedAudioRecord = {
      id: PARAMEDIC_DRAFT_ID,
      blob,
      mimeType: blob.type || 'audio/wav',
      durationSeconds: Math.max(1, Math.round(durationSeconds)),
      createdAt: new Date().toISOString(),
      language,
      status: 'completed',
      retryCount: 0,
      transcript: transcript || '',
      kind: 'paramedic_draft',
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(record);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  }

  public async getParamedicDraft(): Promise<QueuedAudioRecord | null> {
    return this.getById(PARAMEDIC_DRAFT_ID);
  }

  public async clearParamedicDraft(): Promise<void> {
    await this.delete(PARAMEDIC_DRAFT_ID);
  }
}

export const audioStorageQueue = new AudioStorageQueue();
