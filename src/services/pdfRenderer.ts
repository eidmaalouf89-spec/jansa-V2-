// src/services/pdfRenderer.ts — v5 (fast)
// PDF → JPEG rendering — dispatches to a Web Worker.
//
// v5 changes:
//   - RENDER_SCALE lowered from 1.0 → 0.5 (4× fewer pixels)
//   - preloadWorker() warms up pdf.js on app startup (hides CDN latency)
//   - pdf.js sub-worker disabled in renderWorker (no second CDN fetch)
//
// Pipeline:
//   Main thread                          Worker thread
//   ─────────────                        ─────────────
//   ArrayBuffer  ──── transfer ────►  pdf.js → OffscreenCanvas → JPEG Blob
//                ◄─── transfer ────   { blob, width, height }

import type { RenderResponse } from './renderWorker';

/** Scale factor. 0.5 = 36 DPI — fast render, good enough for on-screen floor plans.
 *  Construction PDFs are huge (3000+ px at 1.0); 0.5 renders 4× fewer pixels. */
export const RENDER_SCALE = 0.5;

/** Metadata stored alongside the rendered blob in IndexedDB. */
export interface RenderedMeta {
  nativeWidth: number;
  nativeHeight: number;
}

/** In-memory representation with a blob URL ready for <img>. */
export interface RenderedImage {
  blobUrl: string;
  nativeWidth: number;
  nativeHeight: number;
}

/** Result of a render — raw Blob + dimensions. */
export interface RenderResult {
  blob: Blob;
  nativeWidth: number;
  nativeHeight: number;
}

// ─── Worker singleton ─────────────────────────────────────────────────────

let worker: Worker | null = null;
const pendingJobs = new Map<string, {
  resolve: (result: RenderResult) => void;
  reject: (err: Error) => void;
}>();

function getWorker(): Worker {
  if (worker) return worker;

  worker = new Worker(
    new URL('./renderWorker.ts', import.meta.url),
    { type: 'module' },
  );

  worker.onmessage = (e: MessageEvent<RenderResponse>) => {
    const { id, blob, nativeWidth, nativeHeight, error } = e.data;
    const job = pendingJobs.get(id);
    if (!job) return;
    pendingJobs.delete(id);

    if (error || !blob) {
      job.reject(new Error(error || 'Render failed'));
    } else {
      job.resolve({ blob, nativeWidth: nativeWidth!, nativeHeight: nativeHeight! });
    }
  };

  worker.onerror = (e) => {
    console.warn('[pdfRenderer] Worker error:', e.message);
    // Reject all pending jobs
    for (const [id, job] of pendingJobs) {
      job.reject(new Error(`Worker error: ${e.message}`));
      pendingJobs.delete(id);
    }
  };

  return worker;
}

let jobCounter = 0;

/**
 * Render a PDF page from an ArrayBuffer.
 * Runs entirely in a Web Worker — main thread is NOT blocked.
 *
 * The ArrayBuffer is transferred (zero-copy) to the worker,
 * so it becomes unusable in the main thread after this call.
 */
export function renderPdfFromBuffer(
  buffer: ArrayBuffer,
  pageIndex: number = 0,
  scale: number = RENDER_SCALE,
): Promise<RenderResult> {
  return new Promise((resolve, reject) => {
    const id = `render_${++jobCounter}`;
    pendingJobs.set(id, { resolve, reject });

    try {
      getWorker().postMessage(
        { id, buffer, pageIndex, scale },
        [buffer],  // transfer list — zero-copy
      );
    } catch (err) {
      pendingJobs.delete(id);
      reject(err);
    }
  });
}

/**
 * Legacy: render from a base64 data-URL.
 * Converts to ArrayBuffer first, then dispatches to worker.
 */
export async function renderPdfToBlob(
  pdfDataUrl: string,
  pageIndex: number = 0,
): Promise<RenderResult> {
  const match = pdfDataUrl.match(/^data:[^;]+;base64,(.+)$/);
  if (!match) throw new Error('Invalid PDF data URL.');

  const binaryStr = atob(match[1]);
  const bytes = new Uint8Array(binaryStr.length);
  for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);

  return renderPdfFromBuffer(bytes.buffer, pageIndex);
}

/**
 * Legacy compat: render and return a blob URL directly.
 */
export async function renderPdfToImage(
  pdfDataUrl: string,
  pageIndex: number = 0,
): Promise<RenderedImage> {
  const { blob, nativeWidth, nativeHeight } = await renderPdfToBlob(pdfDataUrl, pageIndex);
  const blobUrl = URL.createObjectURL(blob);
  return { blobUrl, nativeWidth, nativeHeight };
}

/**
 * Eagerly create the worker so pdf.js downloads in the background
 * while the user is still on the landing/project page.
 * Call this once on app startup (e.g. in main.tsx or App.tsx).
 */
export function preloadWorker(): void {
  getWorker(); // creates singleton → worker starts fetching pdf.js CDN immediately
}
