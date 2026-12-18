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
import { getCharacter } from '../src/data.js'

// Explicit live acceptance test: one paid image + its required vision check.
// Uses an existing synthetic museum avatar as a visitor in an isolated temp DB.
// Never opens the production DB or publishes to the production gallery.
export async function runLiveSmoke() {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'museum-ai-smoke-'))
  const trace = []
  let instance, server
  let stage = 'setup'
  try {
    const visitor = getCharacter('roekmini')
    const photo = await sharp(await fs.readFile(path.join(root, 'public', visitor.reference))).rotate().resize({ width: 1536, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
    const fetchImpl = async (url, options) => {
      const response = await fetch(url, options)
      let kind
      if (String(url).endsWith('/images')) kind = 'image-generation'
      else if (String(url).endsWith('/chat/completions')) kind = 'cast-validation'
      else if (String(url).includes(':generateContent')) {
        const body = JSON.parse(options.body)
        kind = body.generationConfig?.responseModalities?.includes('IMAGE') ? 'image-generation' : 'cast-validation'
      } else if (options?.method === 'GET' && String(url).includes('/models/')) kind = 'model-metadata'
      if (kind) trace.push({ kind, status: response.status })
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
    return { ok: true, provider: result.provider, castModel: manifest.castValidation.model, totalPeople: 2, pngWidth: metadata.width, pngHeight: metadata.height, qrDownloadOk: true, thumbnailOk: true, isolatedData: true, trace }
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
    const result = await runLiveSmoke()
    console.log(JSON.stringify(result))
    if (!result.ok) process.exitCode = 1
  }
}
