import test from 'node:test'
import assert from 'node:assert/strict'
import Database from 'better-sqlite3'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const root = fileURLToPath(new URL('../', import.meta.url))
const script = path.join(root, 'server/inspect-generation-jobs.js')

async function temporary(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'museum-inspect-jobs-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  return dir
}

function ledger(dir, statuses) {
  const db = new Database(path.join(dir, 'photobooth.db'))
  db.exec('CREATE TABLE generation_jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL)')
  const insert = db.prepare('INSERT INTO generation_jobs (id, status) VALUES (?, ?)')
  statuses.forEach((status, index) => insert.run(`fixture-${index}`, status))
  db.close()
}

function readStatuses(dir) {
  const db = new Database(path.join(dir, 'photobooth.db'), { readonly: true, fileMustExist: true })
  try { return db.prepare('SELECT status FROM generation_jobs ORDER BY id').all().map((row) => row.status) }
  finally { db.close() }
}

async function inspect(dir, options = {}) {
  try {
    const result = await execute(process.execPath, [options.script || script], {
      cwd: options.cwd || dir,
      env: options.env || { ...process.env, DATA_DIR: dir },
      timeout: 10000,
    })
    return { ...result, code: 0 }
  } catch (error) {
    if (!Number.isInteger(error.code)) throw error
    return { stdout: error.stdout, stderr: error.stderr, code: error.code }
  }
}

test('a finished ledger reports zero jobs and exits successfully without changing receipts', async (t) => {
  const dir = await temporary(t)
  const statuses = ['complete', 'failed']
  ledger(dir, statuses)
  const result = await inspect(dir)
  assert.equal(result.code, 0)
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, running: 0 })
  assert.equal(result.stderr, '')
  assert.deepEqual(readStatuses(dir), statuses)
})

test('active jobs produce exit 2 and remain running after inspection', async (t) => {
  const dir = await temporary(t)
  const statuses = ['running', 'complete', 'running', 'failed']
  ledger(dir, statuses)
  const result = await inspect(dir)
  assert.equal(result.code, 2, 'An operator must not recreate the app while jobs are active')
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, running: 2 })
  assert.equal(result.stderr, '')
  assert.deepEqual(readStatuses(dir), statuses, 'Inspection cannot apply application restart recovery')
})

test('a missing database fails closed and does not create a database or expose paths', async (t) => {
  const dir = await temporary(t)
  const result = await inspect(dir)
  assert.equal(result.code, 1)
  assert.equal(result.stdout, '')
  assert.deepEqual(JSON.parse(result.stderr), { ok: false, code: 'GENERATION_JOBS_UNAVAILABLE' })
  assert.equal(result.stderr.includes(dir), false)
  assert.deepEqual(await fs.readdir(dir), [])
})

test('an existing database without the ledger fails without initializing application tables', async (t) => {
  const dir = await temporary(t)
  const db = new Database(path.join(dir, 'photobooth.db'))
  db.exec('CREATE TABLE unrelated_fixture (id INTEGER PRIMARY KEY)')
  db.close()
  const result = await inspect(dir)
  assert.equal(result.code, 1)
  assert.equal(result.stdout, '')
  assert.deepEqual(JSON.parse(result.stderr), { ok: false, code: 'GENERATION_JOBS_UNAVAILABLE' })
  const check = new Database(path.join(dir, 'photobooth.db'), { readonly: true, fileMustExist: true })
  try {
    assert.deepEqual(check.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all(), [{ name: 'unrelated_fixture' }])
  } finally { check.close() }
})

test('without DATA_DIR the CLI reads project-root data independently of the terminal directory', async (t) => {
  const dir = await temporary(t)
  const project = path.join(dir, 'project')
  const data = path.join(project, 'data')
  const elsewhere = path.join(dir, 'elsewhere')
  await fs.mkdir(path.join(project, 'server'), { recursive: true })
  await fs.mkdir(data)
  await fs.mkdir(elsewhere)
  await fs.writeFile(path.join(project, 'package.json'), JSON.stringify({ type: 'module' }))
  await fs.copyFile(script, path.join(project, 'server/inspect-generation-jobs.js'))
  await fs.symlink(path.join(root, 'node_modules'), path.join(project, 'node_modules'), 'dir')
  ledger(data, ['running'])
  const env = { ...process.env }
  delete env.DATA_DIR
  const result = await inspect(data, { script: path.join(project, 'server/inspect-generation-jobs.js'), cwd: elsewhere, env })
  assert.equal(result.code, 2)
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, running: 1 })
  assert.deepEqual(readStatuses(data), ['running'])
  assert.deepEqual(await fs.readdir(elsewhere), [])
})
