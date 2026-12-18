import Database from 'better-sqlite3'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// Inspect the existing ledger without starting the application: createApp()
// would mark running requests interrupted during its startup recovery.
const root = fileURLToPath(new URL('../', import.meta.url))
const dataDir = process.env.DATA_DIR || path.join(root, 'data')
let db
try {
  db = new Database(path.join(dataDir, 'photobooth.db'), { readonly: true, fileMustExist: true })
  const { running } = db.prepare('SELECT COUNT(*) AS running FROM generation_jobs WHERE status = ?').get('running')
  console.log(JSON.stringify({ ok: true, running }))
  if (running > 0) process.exitCode = 2
} catch {
  console.error(JSON.stringify({ ok: false, code: 'GENERATION_JOBS_UNAVAILABLE' }))
  process.exitCode = 1
} finally {
  db?.close()
}
