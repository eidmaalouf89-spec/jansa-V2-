// src/services/fileStore.ts
// IndexedDB-backed store for project files.
//
// Three stores:
//  1. "file_data"    — legacy PDF data-URLs (base64 strings) — kept for migration
//  2. "pdf_blobs"    — raw PDF Blobs (no base64, 33% smaller than data URLs)
//  3. "render_cache" — rendered floor-plan JPEG images (Blob + metadata)
//
// Stores 2 and 3 act as a "hidden folder" on disk.  Nothing stays in RAM.

import type { RenderedMeta } from './pdfRenderer';

const DB_NAME = 'jansa_file_store';
const DB_VERSION = 3;  // 1→file_data, 2→render_cache, 3→pdf_blobs
const FILE_STORE = 'file_data';      // legacy
const PDF_STORE = 'pdf_blobs';       // new: raw Blob storage
const RENDER_STORE = 'render_cache';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FILE_STORE)) {
        db.createObjectStore(FILE_STORE);
      }
      if (!db.objectStoreNames.contains(RENDER_STORE)) {
        db.createObjectStore(RENDER_STORE);
      }
      if (!db.objectStoreNames.contains(PDF_STORE)) {
        db.createObjectStore(PDF_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// ─── Raw PDF Blob storage (primary path — no base64) ───────────────────────

/**
 * Store a raw PDF Blob in IndexedDB.
 * Key format: `${projectId}/floor_${floorId}`
 */
export async function storePdfBlob(projectId: string, floorId: string, blob: Blob): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(PDF_STORE, 'readwrite');
    tx.objectStore(PDF_STORE).put(blob, `${projectId}/floor_${floorId}`);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[fileStore] Failed to store PDF blob:', err);
  }
}

/**
 * Load a raw PDF Blob from IndexedDB.
 * Returns the Blob or null.
 */
export async function loadPdfBlob(projectId: string, floorId: string): Promise<Blob | null> {
  try {
    const db = await openDB();
    const tx = db.transaction(PDF_STORE, 'readonly');
    const req = tx.objectStore(PDF_STORE).get(`${projectId}/floor_${floorId}`);
    const result = await new Promise<Blob | null>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch (err) {
    console.warn('[fileStore] Failed to load PDF blob:', err);
    return null;
  }
}

/**
 * Remove a PDF Blob from IndexedDB.
 */
export async function removePdfBlob(projectId: string, floorId: string): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(PDF_STORE, 'readwrite');
    tx.objectStore(PDF_STORE).delete(`${projectId}/floor_${floorId}`);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[fileStore] Failed to remove PDF blob:', err);
  }
}

// ─── Legacy PDF data-URL storage (kept for migration) ──────────────────────

export async function storeFileData(projectId: string, fileId: string, dataUrl: string): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(FILE_STORE, 'readwrite');
    tx.objectStore(FILE_STORE).put(dataUrl, `${projectId}/${fileId}`);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[fileStore] Failed to store file data:', err);
  }
}

export async function loadFileData(projectId: string, fileId: string): Promise<string | null> {
  try {
    const db = await openDB();
    const tx = db.transaction(FILE_STORE, 'readonly');
    const req = tx.objectStore(FILE_STORE).get(`${projectId}/${fileId}`);
    const result = await new Promise<string | null>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch (err) {
    console.warn('[fileStore] Failed to load file data:', err);
    return null;
  }
}

export async function removeFileData(projectId: string, fileId: string): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(FILE_STORE, 'readwrite');
    tx.objectStore(FILE_STORE).delete(`${projectId}/${fileId}`);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[fileStore] Failed to remove file data:', err);
  }
}

export async function loadAllFileData(projectId: string): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  try {
    const db = await openDB();
    const tx = db.transaction(FILE_STORE, 'readonly');
    const store = tx.objectStore(FILE_STORE);
    const prefix = `${projectId}/`;
    const req = store.openCursor();
    await new Promise<void>((resolve, reject) => {
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const key = cursor.key as string;
          if (key.startsWith(prefix)) {
            result.set(key.slice(prefix.length), cursor.value);
          }
          cursor.continue();
        } else { resolve(); }
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch (err) {
    console.warn('[fileStore] Failed to load all file data:', err);
  }
  return result;
}

// ─── Rendered image cache (disk-backed "hidden folder") ────────────────────

interface CachedRender {
  blob: Blob;
  meta: RenderedMeta;
}

export async function storeRenderedImage(
  projectId: string,
  floorId: string,
  blob: Blob,
  meta: RenderedMeta,
): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(RENDER_STORE, 'readwrite');
    const record: CachedRender = { blob, meta };
    tx.objectStore(RENDER_STORE).put(record, `${projectId}/render_${floorId}`);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[fileStore] Failed to store rendered image:', err);
  }
}

export async function loadRenderedImage(
  projectId: string,
  floorId: string,
): Promise<{ blob: Blob; meta: RenderedMeta } | null> {
  try {
    const db = await openDB();
    const tx = db.transaction(RENDER_STORE, 'readonly');
    const req = tx.objectStore(RENDER_STORE).get(`${projectId}/render_${floorId}`);
    const result = await new Promise<CachedRender | null>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return result;
  } catch (err) {
    console.warn('[fileStore] Failed to load rendered image:', err);
    return null;
  }
}

export async function removeRenderedImage(projectId: string, floorId: string): Promise<void> {
  try {
    const db = await openDB();
    const tx = db.transaction(RENDER_STORE, 'readwrite');
    tx.objectStore(RENDER_STORE).delete(`${projectId}/render_${floorId}`);
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[fileStore] Failed to remove rendered image:', err);
  }
}

/**
 * Clear ALL rendered images for a project (e.g. when render scale changes).
 */
export async function clearRenderCache(projectId: string): Promise<void> {
  const prefix = `${projectId}/render_`;
  try {
    const db = await openDB();
    const tx = db.transaction(RENDER_STORE, 'readwrite');
    const store = tx.objectStore(RENDER_STORE);
    const req = store.openKeyCursor();
    await new Promise<void>((resolve, reject) => {
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          if ((cursor.key as string).startsWith(prefix)) {
            store.delete(cursor.key);
          }
          cursor.continue();
        } else { resolve(); }
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch (err) {
    console.warn('[fileStore] Failed to clear render cache:', err);
  }
}

/**
 * Check which floors have a cached render.  Returns a Set of floor IDs.
 * Lightweight — only reads keys, not the Blob data.
 */
export async function getRenderedFloorIds(projectId: string): Promise<Set<string>> {
  const ids = new Set<string>();
  const prefix = `${projectId}/render_`;
  try {
    const db = await openDB();
    const tx = db.transaction(RENDER_STORE, 'readonly');
    const req = tx.objectStore(RENDER_STORE).openKeyCursor();
    await new Promise<void>((resolve, reject) => {
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const key = cursor.key as string;
          if (key.startsWith(prefix)) {
            ids.add(key.slice(prefix.length));
          }
          cursor.continue();
        } else { resolve(); }
      };
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch (err) {
    console.warn('[fileStore] Failed to enumerate rendered images:', err);
  }
  return ids;
}
