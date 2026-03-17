// src/services/pdfToImage.ts
// Renders PDF pages to JPEG images using pdf.js for Claude vision analysis.

const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379/pdf.min.mjs';
const PDFJS_WORKER_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379/pdf.worker.min.mjs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfjsLib: any = null;
let loadPromise: Promise<boolean> | null = null;

async function ensurePdfJs(): Promise<boolean> {
  if (pdfjsLib) return true;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const mod = await import(/* @vite-ignore */ PDFJS_CDN);
      pdfjsLib = mod;
      pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
      return true;
    } catch (err) {
      console.warn('[pdfToImage] Failed to load pdf.js:', err);
      return false;
    }
  })();

  return loadPromise;
}

export interface PdfPageImage {
  pageNumber: number;
  dataUrl: string;       // data:image/jpeg;base64,...
  mediaType: string;     // image/jpeg
  base64Data: string;    // raw base64
  width: number;
  height: number;
}

/**
 * Render PDF pages to JPEG images.
 * @param dataUrl - The PDF file as a data URL (data:application/pdf;base64,...)
 * @param maxPages - Maximum number of pages to render (default: 5, to limit API payload)
 * @param scale - Render scale (default: 1.5 for good quality without being huge)
 */
export async function pdfToImages(
  dataUrl: string,
  maxPages = 5,
  scale = 1.5,
): Promise<PdfPageImage[]> {
  const loaded = await ensurePdfJs();
  if (!loaded) return [];

  try {
    // Extract base64 data from data URL
    const match = dataUrl.match(/^data:[^;]+;base64,(.+)$/);
    if (!match) return [];

    const binaryStr = atob(match[1]);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }

    const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
    const numPages = Math.min(pdf.numPages, maxPages);
    const images: PdfPageImage[] = [];

    for (let i = 1; i <= numPages; i++) {
      const page = await pdf.getPage(i);
      const viewport = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      await page.render({ canvasContext: ctx, viewport }).promise;

      // Convert to JPEG (good balance of quality and size)
      const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.85);
      const jpegMatch = jpegDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (jpegMatch) {
        images.push({
          pageNumber: i,
          dataUrl: jpegDataUrl,
          mediaType: jpegMatch[1],
          base64Data: jpegMatch[2],
          width: viewport.width,
          height: viewport.height,
        });
      }

      // Clean up
      canvas.width = 0;
      canvas.height = 0;
    }

    return images;
  } catch (err) {
    console.warn('[pdfToImage] Failed to render PDF pages:', err);
    return [];
  }
}
