/**
 * server/p6-api.ts — Backend API that bridges the browser to the
 * MPXJ Java CLI exporter (tools/p6-exporter.jar).
 *
 * Endpoints:
 *   GET  /                     → Info page (so navigating here isn't confusing)
 *   GET  /api/export/health    → Preflight check (jar exists? java works?)
 *   POST /api/export/p6-xer   → CanonicalSchedule JSON in → XER file out
 *
 * Start:
 *   npx tsx server/p6-api.ts          (standalone)
 *   npm run dev:all                    (alongside Vite via concurrently)
 */

import express from 'express';
import cors from 'cors';
import { writeFileSync, readFileSync, unlinkSync, existsSync } from 'fs';
import { spawn } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import { tmpdir } from 'os';

// ── Paths ────────────────────────────────────────────────────────────────────
const __filename = fileURLToPath(import.meta.url);
const __dirname  = dirname(__filename);
const JAR_PATH   = join(__dirname, '..', 'tools', 'p6-exporter.jar');

const PORT = parseInt(process.env.P6_API_PORT ?? '3001', 10);

// ── Express setup ────────────────────────────────────────────────────────────
const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: '20mb' }));

// ── GET / — friendly landing ─────────────────────────────────────────────────
app.get('/', (_req, res) => {
  res.json({
    service: 'JANSA — P6 Export API',
    hint: 'Open the app at http://localhost:5173',
    endpoints: {
      health: 'GET  /api/export/health',
      export: 'POST /api/export/p6-xer',
    },
  });
});

// ── GET /api/export/health ───────────────────────────────────────────────────
app.get('/api/export/health', (_req, res) => {
  const jarExists = existsSync(JAR_PATH);

  // Quick java -version check (writes to stderr)
  let javaOk = false;
  let javaVersion = '';
  const child = spawn('java', ['-version'], { stdio: ['ignore', 'pipe', 'pipe'] });

  let stderr = '';
  child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
  child.on('error', () => { /* java not found */ });
  child.on('close', (code) => {
    if (code === 0 || stderr.includes('version')) {
      javaOk = true;
      javaVersion = stderr.split('\n')[0].trim();
    }
    res.json({
      status: jarExists && javaOk ? 'ok' : 'error',
      jarPath: JAR_PATH,
      jarExists,
      javaAvailable: javaOk,
      javaVersion,
    });
  });
});

// ── POST /api/export/p6-xer ─────────────────────────────────────────────────
app.post('/api/export/p6-xer', (req, res) => {
  const canonical = req.body;

  // ─ Validate ────────────────────────────────────────────────────────────────
  if (!canonical || !canonical.exportKind) {
    res.status(400).json({ error: 'Body must be a CanonicalSchedule JSON with exportKind.' });
    return;
  }
  if (!existsSync(JAR_PATH)) {
    res.status(500).json({ error: `p6-exporter.jar not found at ${JAR_PATH}` });
    return;
  }

  // ─ Temp files ──────────────────────────────────────────────────────────────
  const uid       = randomUUID().slice(0, 8);
  const tmp       = tmpdir();
  const inPath    = join(tmp, `canonical_${uid}.json`);
  const outPath   = join(tmp, `output_${uid}.xer`);

  // 1. Write input JSON
  writeFileSync(inPath, JSON.stringify(canonical, null, 2), 'utf-8');
  console.log(`[P6] Wrote ${inPath}  (${canonical.activities?.length ?? 0} activities, ${canonical.relationships?.length ?? 0} rels)`);

  // 2. Spawn java -jar (no shell — safe with spaces in paths)
  const child = spawn('java', ['-jar', JAR_PATH, inPath, outPath], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
  child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });

  // 3. Timeout guard (60 s)
  const timer = setTimeout(() => {
    child.kill('SIGKILL');
    cleanup();
    if (!res.headersSent) {
      res.status(504).json({ error: 'MPXJ exporter timed out after 60 s.' });
    }
  }, 60_000);

  child.on('error', (err) => {
    clearTimeout(timer);
    cleanup();
    console.error('[P6] spawn error:', err.message);
    const hint = err.message.includes('ENOENT')
      ? 'Java is not installed or not on PATH.'
      : err.message;
    if (!res.headersSent) {
      res.status(500).json({ error: `Could not launch java: ${hint}` });
    }
  });

  child.on('close', (code) => {
    clearTimeout(timer);
    if (stdout) console.log(`[P6] stdout:\n${stdout.trim()}`);
    if (stderr) console.error(`[P6] stderr:\n${stderr.trim()}`);

    // Non-zero exit → report stderr
    if (code !== 0) {
      cleanup();
      if (!res.headersSent) {
        res.status(500).json({
          error: `p6-exporter exited with code ${code}.`,
          detail: stderr || stdout || '(no output)',
        });
      }
      return;
    }

    // Check output file exists
    if (!existsSync(outPath)) {
      cleanup();
      if (!res.headersSent) {
        res.status(500).json({ error: 'Exporter finished but produced no .xer file.' });
      }
      return;
    }

    // 4. Stream back
    const xer = readFileSync(outPath);
    const safeName = (canonical.project?.name ?? 'export')
      .replace(/[^a-zA-Z0-9]/g, '_');

    console.log(`[P6] XER generated: ${xer.length} bytes → ${safeName}_p6.xer`);

    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeName}_p6.xer"`);
    res.setHeader('Content-Length', String(xer.length));
    res.end(xer);
    cleanup();
  });

  function cleanup() {
    try { unlinkSync(inPath);  } catch { /* ok */ }
    try { unlinkSync(outPath); } catch { /* ok */ }
  }
});

// ── Boot ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  const jarOk = existsSync(JAR_PATH);
  console.log('');
  console.log('  ┌─────────────────────────────────────────────────┐');
  console.log('  │  P6 Export API                                  │');
  console.log(`  │  http://localhost:${PORT}                          │`);
  console.log('  │  App → http://localhost:5173                    │');
  console.log('  └─────────────────────────────────────────────────┘');
  console.log(`  JAR : ${JAR_PATH}`);
  console.log(`  OK  : ${jarOk ? '✓ jar found' : '✗ jar MISSING'}`);
  console.log('');
});
