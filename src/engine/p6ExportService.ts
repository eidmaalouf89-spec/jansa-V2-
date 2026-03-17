/**
 * src/engine/p6ExportService.ts
 *
 * Sends CanonicalSchedule JSON to the backend, which runs
 * java -jar tools/p6-exporter.jar and returns a .xer file.
 */

const ENDPOINT = '/api/export/p6-xer';

/**
 * POST canonical JSON → receive XER blob for download.
 */
export async function exportCanonicalToXER(
  canonicalJson: string,
): Promise<{ blob: Blob; filename: string }> {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: canonicalJson,                     // already a string — no double-encode
  });

  if (!response.ok) {
    let msg = `Server error ${response.status}`;
    try {
      const body = await response.json();
      if (body.error)  msg = body.error;
      if (body.detail) msg += `\n${body.detail}`;
    } catch { /* use generic msg */ }
    throw new Error(msg);
  }

  // Filename from Content-Disposition, or fallback
  let filename = 'export_p6.xer';
  const cd = response.headers.get('Content-Disposition');
  if (cd) {
    const m = cd.match(/filename="?([^"]+)"?/);
    if (m) filename = m[1];
  }

  const blob = await response.blob();
  return { blob, filename };
}
