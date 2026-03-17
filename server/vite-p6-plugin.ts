/**
 * server/vite-p6-plugin.ts
 *
 * Vite plugin that adds  POST /api/export/p6-xer  directly into Vite's
 * dev server.  No separate process, no extra terminal.
 *
 * Flow:
 *   1. Frontend POSTs CanonicalSchedule JSON to /api/export/p6-xer
 *   2. Plugin writes JSON to a temp file
 *   3. Spawns:  java -jar tools/p6-exporter.jar input.json output.xer
 *   4. Reads the .xer and streams it back as a download
 *   5. Cleans up temp files
 */

import type { Plugin } from 'vite'
import { spawn } from 'child_process'
import { writeFileSync, readFileSync, unlinkSync, existsSync } from 'fs'
import { join, dirname } from 'path'
import { fileURLToPath } from 'url'
import { randomUUID } from 'crypto'
import { tmpdir } from 'os'
import type { IncomingMessage, ServerResponse } from 'http'

const __filename = fileURLToPath(import.meta.url)
const __dirname  = dirname(__filename)
const JAR_PATH   = join(__dirname, '..', 'tools', 'p6-exporter.jar')

export function p6ExportPlugin(): Plugin {
  return {
    name: 'p6-export',

    configureServer(server) {
      // Register BEFORE Vite's own middleware so our route is hit first
      server.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
        if (req.method === 'POST' && req.url === '/api/export/p6-xer') {
          handleExport(req, res)
        } else {
          next()
        }
      })

      console.log(`[P6 plugin] JAR: ${JAR_PATH}`)
      console.log(`[P6 plugin] JAR exists: ${existsSync(JAR_PATH)}`)
    },
  }
}

// ── Collect the full request body ────────────────────────────────────────────
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    const MAX = 20 * 1024 * 1024  // 20 MB

    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX) {
        reject(new Error('Request body exceeds 20 MB limit.'))
        req.destroy()
      } else {
        chunks.push(chunk)
      }
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')))
    req.on('error', reject)
  })
}

// ── Main handler ─────────────────────────────────────────────────────────────
async function handleExport(req: IncomingMessage, res: ServerResponse) {
  // ── Parse body ───────────────────────────────────────────────────────────
  let canonical: Record<string, unknown>
  try {
    const raw = await readBody(req)
    canonical = JSON.parse(raw)
  } catch (err) {
    sendJson(res, 400, { error: `Bad JSON: ${(err as Error).message}` })
    return
  }

  if (!canonical.exportKind) {
    sendJson(res, 400, { error: 'Body must be CanonicalSchedule JSON (missing exportKind).' })
    return
  }

  // ── JAR check ────────────────────────────────────────────────────────────
  if (!existsSync(JAR_PATH)) {
    sendJson(res, 500, { error: `p6-exporter.jar not found at ${JAR_PATH}` })
    return
  }

  // ── Temp files ───────────────────────────────────────────────────────────
  const uid    = randomUUID().slice(0, 8)
  const tmp    = tmpdir()
  const inPath  = join(tmp, `canonical_${uid}.json`)
  const outPath = join(tmp, `output_${uid}.xer`)

  writeFileSync(inPath, JSON.stringify(canonical, null, 2), 'utf-8')
  console.log(`[P6] Temp input: ${inPath}  (${(canonical.activities as unknown[])?.length ?? 0} activities)`)

  // ── Spawn java ───────────────────────────────────────────────────────────
  const child = spawn('java', ['-jar', JAR_PATH, inPath, outPath], {
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (d: Buffer) => { stdout += d.toString() })
  child.stderr.on('data', (d: Buffer) => { stderr += d.toString() })

  // 60-second timeout
  const timer = setTimeout(() => {
    child.kill('SIGKILL')
    cleanup()
    if (!res.writableEnded) {
      sendJson(res, 504, { error: 'MPXJ exporter timed out (60 s).' })
    }
  }, 60_000)

  child.on('error', (err) => {
    clearTimeout(timer)
    cleanup()
    console.error('[P6] spawn error:', err.message)
    const hint = err.message.includes('ENOENT')
      ? 'Java is not installed or not on PATH.'
      : err.message
    if (!res.writableEnded) {
      sendJson(res, 500, { error: `Cannot launch java: ${hint}` })
    }
  })

  child.on('close', (code) => {
    clearTimeout(timer)
    if (stdout) console.log(`[P6] stdout: ${stdout.trim()}`)
    if (stderr) console.error(`[P6] stderr: ${stderr.trim()}`)

    if (code !== 0) {
      cleanup()
      if (!res.writableEnded) {
        sendJson(res, 500, {
          error: `p6-exporter exited with code ${code}.`,
          detail: stderr || stdout || '(no output)',
        })
      }
      return
    }

    if (!existsSync(outPath)) {
      cleanup()
      if (!res.writableEnded) {
        sendJson(res, 500, { error: 'Exporter finished but produced no .xer file.' })
      }
      return
    }

    // ── Send XER ─────────────────────────────────────────────────────────
    const xer = readFileSync(outPath)
    const safeName = (
      (canonical.project as Record<string, unknown>)?.name as string ?? 'export'
    ).replace(/[^a-zA-Z0-9]/g, '_')

    console.log(`[P6] XER generated: ${xer.length} bytes → ${safeName}_p6.xer`)

    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${safeName}_p6.xer"`,
      'Content-Length': String(xer.length),
    })
    res.end(xer)
    cleanup()
  })

  function cleanup() {
    try { unlinkSync(inPath) }  catch { /* ok */ }
    try { unlinkSync(outPath) } catch { /* ok */ }
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>) {
  const json = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': String(Buffer.byteLength(json)),
  })
  res.end(json)
}
