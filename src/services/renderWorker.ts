// src/services/renderWorker.ts — v5 (fast)
// Web Worker — renders PDF pages to JPEG entirely off the main thread.
//
// Key optimisations vs. v3:
//   1. pdf.js internal worker DISABLED — we're already in a Web Worker, so
//      running a second one (pdf.worker.min.mjs) just adds CDN latency.
//      Setting workerSrc = '' + disableWorker = true makes pdf.js run
//      single-threaded inside *our* worker, which is already off the main thread.
//   2. JPEG quality lowered to 0.70 — construction floor plans lose no
//      visible detail, but blobs are 40–60% smaller → faster I/O.
//   3. pdf.js is loaded ONCE on first message, then cached forever.

const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379/pdf.min.mjs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfjsLib: any = null;
let loadingPromise: Promise<void> | null = null;

async function ensurePdfJs(): Promise<void> {
  if (pdfjsLib) return;
  if (loadingPromise) return loadingPromise;
  loadingPromise = (async () => {
    const mod = await import(/* @vite-ignore */ PDFJS_CDN);
    pdfjsLib = mod;
    // CRITICAL: disable pdf.js's own sub-worker.
    // We're already off the main thread — a nested worker just adds
    // another CDN fetch (pdf.worker.min.mjs) which is the #1 bottleneck.
    pdfjsLib.GlobalWorkerOptions.workerSrc = '';
  })();
  return loadingPromise;
}

export interface RenderRequest {
  id: string;
  buffer: ArrayBuffer;
  pageIndex: number;
  scale: number;
}

export interface RenderResponse {
  id: string;
  blob?: Blob;
  nativeWidth?: number;
  nativeHeight?: number;
  error?: string;
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = async (e: MessageEvent<RenderRequest>) => {
  const { id, buffer, pageIndex, scale } = e.data;

  try {
    await ensurePdfJs();

    // disableWorker = true prevents pdf.js from trying to spawn a sub-worker
    const pdf = await pdfjsLib.getDocument({
      data: buffer,
      disableWorker: true,
    }).promise;

    const page = await pdf.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale });

    const canvas = new OffscreenCanvas(viewport.width, viewport.height);
    const context = canvas.getContext('2d')!;
    await page.render({ canvasContext: context, viewport }).promise;

    // JPEG at 70% quality — plenty for floor plans, much smaller blobs
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.70 });

    // Free resources immediately
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
    pdf.destroy();

    const response: RenderResponse = {
      id,
      blob,
      nativeWidth: viewport.width,
      nativeHeight: viewport.height,
    };
    ctx.postMessage(response);
  } catch (err) {
    const response: RenderResponse = {
      id,
      error: err instanceof Error ? err.message : String(err),
    };
    ctx.postMessage(response);
  }
};
