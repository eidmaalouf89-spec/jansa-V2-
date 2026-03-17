// src/services/pdfExtractor.ts
// Client-side PDF text extraction using pdf.js loaded from CDN.
// Falls back gracefully if pdf.js fails to load.

const PDFJS_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379/pdf.min.mjs';
const PDFJS_WORKER_CDN = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.0.379/pdf.worker.min.mjs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pdfjsLib: any = null;
let loadPromise: Promise<boolean> | null = null;

/**
 * Lazy-load pdf.js from CDN. Returns true if loaded successfully.
 */
async function ensurePdfJs(): Promise<boolean> {
  if (pdfjsLib) return true;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const mod = await import(/* @vite-ignore */ PDFJS_CDN);
      pdfjsLib = mod;
      pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_CDN;
      console.log('[pdfExtractor] pdf.js loaded from CDN');
      return true;
    } catch (err) {
      console.warn('[pdfExtractor] Failed to load pdf.js from CDN:', err);
      return false;
    }
  })();

  return loadPromise;
}

/**
 * Extract text content from a PDF file.
 * Returns the extracted text or null if extraction fails.
 */
export async function extractPdfText(file: File): Promise<string | null> {
  const loaded = await ensurePdfJs();
  if (!loaded) return null;

  try {
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
    const numPages = pdf.numPages;
    const pages: string[] = [];

    for (let i = 1; i <= numPages; i++) {
      const page = await pdf.getPage(i);
      const textContent = await page.getTextContent();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const pageText = textContent.items.map((item: any) => item.str).join(' ');
      if (pageText.trim()) {
        pages.push(`--- Page ${i} ---\n${pageText}`);
      }
    }

    if (pages.length === 0) {
      return null; // No text found — likely a scanned/image PDF
    }

    return pages.join('\n\n');
  } catch (err) {
    console.warn('[pdfExtractor] Failed to extract text from PDF:', err);
    return null;
  }
}

/**
 * Check if a PDF is text-based (has extractable text) or image-based (scanned).
 */
export async function isPdfTextBased(file: File): Promise<boolean> {
  const text = await extractPdfText(file);
  return text !== null && text.trim().length > 50;
}
