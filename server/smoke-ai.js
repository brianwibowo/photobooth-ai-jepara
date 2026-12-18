import 'dotenv/config'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import sharp from 'sharp'
import { createApp } from './index.js'
import { resolveBackupCastModel, resolveCastModel } from './cast-models.js'
import { getCharacter } from '../src/data.js'

function describeRequest(url, options) {
  const { origin, pathname } = new URL(url)
  if (options?.method === 'GET' && pathname.includes('/models/')) return { kind: 'model-metadata' }
  if (origin === 'https://openrouter.ai' && pathname === '/api/v1/images') return { kind: 'image-generation' }
  if (origin === 'https://openrouter.ai' && pathname === '/api/v1/chat/completions') {
    const body = JSON.parse(options.body)
    if (body.modalities?.includes('image')) return { kind: 'image-generation' }
    if (body.response_format?.json_schema?.name === 'closed_cast_assessment') {
      return { kind: 'cast-validation', provider: 'openrouter', model: body.model }
    }
  }
  if (origin === 'https://generativelanguage.googleapis.com' && pathname.endsWith(':generateContent')) {
    const body = JSON.parse(options.body)
    if (body.generationConfig?.responseModalities?.includes('IMAGE')) return { kind: 'image-generation' }
    return { kind: 'cast-validation', provider: 'gemini', model: decodeURIComponent(path.basename(pathname, ':generateContent')) }
  }
  return null
}

// Explicit live acceptance test: one paid image + its required vision check.
// Uses an existing synthetic museum avatar as a visitor in an isolated temp DB.
// Never opens the production DB or publishes to the production gallery.
export async function runLiveSmoke({ backup = false } = {}) {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'museum-ai-smoke-'))
  const trace = []
  let instance, server
  let stage = 'setup'
  try {
    const primaryModel = resolveCastModel('openrouter', process.env.OPENROUTER_CAST_MODEL)
    const backupModel = resolveBackupCastModel(process.env.OPENROUTER_CAST_BACKUP_MODEL)
    if (backup && (!process.env.OPENROUTER_API_KEY?.trim() || primaryModel === backupModel)) {
      return { ok: false, code: 'SMOKE_BACKUP_CONFIG_INVALID', stage, trace }
    }
    const visitor = getCharacter('roekmini')
    const photo = await sharp(await fs.readFile(path.join(root, 'public', visitor.reference))).rotate().resize({ width: 1536, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
    const fetchImpl = async (url, options) => {
      const entry = describeRequest(url, options)
      if (!entry) return fetch(url, options)
      if (backup && entry.kind === 'image-generation' && trace.some((event) => event.kind === 'image-generation')) {
        throw Object.assign(new Error('The backup verifier smoke allows one image generation'), { code: 'SMOKE_REPEATED_IMAGE' })
      }
      trace.push(entry)
      if (backup && entry.kind === 'cast-validation' && entry.provider === 'openrouter' && entry.model === primaryModel) {
        entry.status = 503
        entry.simulated = true
        return new Response(null, { status: entry.status })
      }
      const response = await fetch(url, options)
      entry.status = response.status
      return response
    }
    server = http.createServer()
    server.listen(0, '127.0.0.1')
    await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject) })
    const base = `http://127.0.0.1:${server.address().port}`
    instance = createApp({ dataDir, fetchImpl, publicBaseUrl: base, emailOptions: { env: {}, autoStart: false } })
    server.on('request', instance.app)
    const form = new FormData()
    form.append('photo', new Blob([photo], { type: 'image/jpeg' }), 'synthetic-visitor.jpg')
    form.append('people', '1')
    form.append('characterId', 'sosroningrat')
    form.append('sceneId', 'sosroningrat-menjelaskan')
    form.append('backgroundStyle', 'vintage')
    stage = 'generation'
    const response = await fetch(base + '/api/generate', { method: 'POST', headers: { 'x-generation-id': crypto.randomUUID() }, body: form, signal: AbortSignal.timeout(420000) })
    const result = await response.json()
    if (!response.ok) throw Object.assign(new Error('Live smoke generation failed'), { code: result.code || 'SMOKE_GENERATION_FAILED', httpStatus: response.status })
    stage = 'result'
    assert.ok(['openrouter', 'gemini'].includes(result.provider))
    assert.equal(result.character.id, 'sosroningrat')
    const row = instance.db.prepare('SELECT manifest_json FROM results WHERE id = ?').get(result.id)
    const manifest = JSON.parse(row.manifest_json)
    if (backup) {
      assert.equal(manifest.castValidation.provider, 'openrouter')
      assert.equal(manifest.castValidation.model, backupModel)
      const inferenceCalls = trace.filter((event) => event.kind !== 'model-metadata')
      assert.deepEqual(inferenceCalls, [
        { kind: 'image-generation', status: 200 },
        { kind: 'cast-validation', provider: 'openrouter', model: primaryModel, status: 503, simulated: true },
        { kind: 'cast-validation', provider: 'openrouter', model: backupModel, status: 200 },
      ])
    }
    assert.equal(manifest.castValidation.sourceVisitorCount, 1)
    assert.equal(manifest.castValidation.outputVisitorCount, 1)
    assert.equal(manifest.castValidation.historicalFigureCount, 1)
    assert.equal(manifest.castValidation.totalPeople, 2)
    assert.ok(result.qrUrl.startsWith(base + '/api/download/'))
    const download = await fetch(result.qrUrl)
    assert.equal(download.status, 200)
    const image = Buffer.from(await download.arrayBuffer())
    const metadata = await sharp(image).metadata()
    assert.equal(metadata.format, 'png')
    assert.ok(metadata.width > 0 && metadata.height > 0)
    const thumbnail = await fetch(base + result.thumbnailUrl)
    assert.equal(thumbnail.status, 200)
    const thumbMetadata = await sharp(Buffer.from(await thumbnail.arrayBuffer())).metadata()
    assert.equal(thumbMetadata.format, 'webp')
    assert.ok(thumbMetadata.width > 0 && thumbMetadata.height > 0)
    return { ok: true, provider: result.provider, castProvider: manifest.castValidation.provider, castModel: manifest.castValidation.model, totalPeople: 2, pngWidth: metadata.width, pngHeight: metadata.height, qrDownloadOk: true, thumbnailOk: true, isolatedData: true, trace }
  } catch (error) {
    return { ok: false, code: error.code || 'SMOKE_FAILED', httpStatus: error.httpStatus, stage, trace }
  } finally {
    if (server) { server.closeIdleConnections?.(); await new Promise((resolve) => server.close(resolve)) }
    await instance?.close()
    await fs.rm(dataDir, { recursive: true, force: true })
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  if (!process.argv.includes('--live')) {
    console.error(JSON.stringify({ ok: false, code: 'LIVE_OPT_IN_REQUIRED', message: 'Use --live to make one paid image and vision request with a synthetic visitor.' }))
    process.exitCode = 2
  } else {
    const result = await runLiveSmoke({ backup: process.argv.includes('--backup') })
    console.log(JSON.stringify(result))
    if (!result.ok) process.exitCode = 1
  }
}
