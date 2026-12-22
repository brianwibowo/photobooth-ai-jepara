import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import multer from 'multer'
import sharp from 'sharp'
import Database from 'better-sqlite3'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { characters, sceneCatalog, getCharacter, getSceneForCharacter, BACKGROUND_STYLES, DEFAULT_BACKGROUND_STYLE } from '../src/data.js'
import { createPhotoEmailService } from './photo-email.js'
import { buildGenerationPrompt, generationReferenceLabels } from './generation-prompt.js'
import { createConfiguredCastValidator } from './cast-validation.js'
import { resolveBackupCastModel, resolveCastModel } from './cast-models.js'
import { createGenerationJobs } from './generation-jobs.js'
import { resultFilename } from './result-filename.js'
import { MAX_VISITORS } from '../src/config.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(__dirname, '..')
const DEFAULT_MODEL = 'gemini-nano-banana-2.1'
// Generated masters remain available to the kiosk/gallery for seven days by
// default. Set RESULT_RETENTION_MS=0 to keep the archive until an operator
// removes it. The QR/download token has a much shorter lifetime so a printed
// or displayed QR code cannot be reused indefinitely.
const DEFAULT_RESULT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const DEFAULT_DOWNLOAD_TTL_MS = 60 * 1000
const RESULT_CONTINUE_GRACE_MS = 10 * 1000
const RESULT_EXTENSION_MS = 15 * 1000
const DEFAULT_MAX_UPLOAD_MB = 8
const DEFAULT_MAX_PIXELS = 24_000_000
const GALLERY_LIMIT = 8

const safeJson = (value, fallback) => {
  try { return JSON.parse(value) } catch { return fallback }
}
function galleryJpgName(thumbnail) {
  return thumbnail.replace(/-thumb\.webp$/, '.jpg')
}
function galleryUrls(row) {
  const file = encodeURIComponent(row.thumbnail_file)
  return {
    thumbnailUrl: `/api/gallery/image/${file}`,
    previewUrl: `/api/gallery/preview/${file}`,
    jpgUrl: `/api/gallery/jpg/${encodeURIComponent(galleryJpgName(row.thumbnail_file))}`,
  }
}
const uniqueToken = () => crypto.randomBytes(32).toString('base64url')
const csvEscape = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`
function formatRetryDelay(value) {
  const match = String(value || '').match(/^(\d+(?:\.\d+)?)(ms|s|m|h)$/i)
  if (!match) return ''
  const amount = Number(match[1]); const unit = match[2].toLowerCase()
  const seconds = unit === 'ms' ? amount / 1000 : unit === 'm' ? amount * 60 : unit === 'h' ? amount * 3600 : amount
  if (seconds < 60) return ` Coba lagi dalam ${Math.max(1, Math.ceil(seconds))} detik.`
  if (seconds < 3600) return ` Coba lagi dalam ${Math.ceil(seconds / 60)} menit.`
  return ` Coba lagi dalam ${Math.ceil(seconds / 3600)} jam.`
}

function catalogMaps() {
  const characterMap = Object.fromEntries(characters.map((item) => [item.id, item]))
  const sceneMap = Object.fromEntries(sceneCatalog.map((item) => [item.id, item]))
  return { characterMap, sceneMap }
}

function createDatabase(dataDir) {
  fsSync.mkdirSync(dataDir, { recursive: true })
  const db = new Database(path.join(dataDir, 'photobooth.db'))
  db.pragma('journal_mode = WAL')
  db.exec(`
    CREATE TABLE IF NOT EXISTS results (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT UNIQUE NOT NULL,
      image_file TEXT NOT NULL,
      thumbnail_file TEXT NOT NULL,
      scene_id TEXT NOT NULL,
      character_id TEXT NOT NULL,
      background_style TEXT NOT NULL DEFAULT 'vintage',
      manifest_json TEXT,
      provider TEXT NOT NULL DEFAULT 'unknown',
      is_public INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      expires_at TEXT,
      download_expires_at TEXT,
      continuation_used INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS guests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      result_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      gender TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(result_id) REFERENCES results(id)
    );
  `)
  try { db.exec('ALTER TABLE results ADD COLUMN expires_at TEXT') } catch (error) {
    if (!/duplicate column name/i.test(error.message)) throw error
  }
  try { db.exec('ALTER TABLE results ADD COLUMN download_expires_at TEXT') } catch (error) {
    if (!/duplicate column name/i.test(error.message)) throw error
  }
  try { db.exec('ALTER TABLE results ADD COLUMN continuation_used INTEGER NOT NULL DEFAULT 0') } catch (error) {
    if (!/duplicate column name/i.test(error.message)) throw error
  }
  for (const definition of ["background_style TEXT NOT NULL DEFAULT 'vintage'", 'manifest_json TEXT']) {
    try { db.exec(`ALTER TABLE results ADD COLUMN ${definition}`) } catch (error) {
      if (!/duplicate column name/i.test(error.message)) throw error
    }
  }
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)')
  db.transaction(() => {
    const migration = 'openrouter-gallery-v1'
    if (db.prepare('SELECT name FROM schema_migrations WHERE name = ?').get(migration)) return
    // Earlier releases marked every OpenRouter result private by mistake.
    // Repair those legacy rows once; later visibility changes stay respected.
    db.prepare("UPDATE results SET is_public = 1 WHERE provider = 'openrouter' AND is_public = 0").run()
    db.prepare('INSERT INTO schema_migrations (name) VALUES (?)').run(migration)
  })()
  return db
}

function getOutputImage(payload) {
  const parts = []
  for (const candidate of payload?.candidates || []) parts.push(...(candidate?.content?.parts || []))
  parts.push(...(payload?.output || []))
  for (const part of parts) {
    const data = part?.inlineData?.data || part?.inline_data?.data || part?.data
    if (part?.inlineData?.mimeType?.startsWith('image/') || part?.inline_data?.mime_type?.startsWith('image/') || (part?.type === 'image' && data)) return data
  }
  return null
}

// A lost reply may still mean that a paid image was created. In that case
// don't start another generator automatically, even if a backup is configured.
function uncertainGeneration(error) {
  return ['AbortError', 'TimeoutError', 'TypeError'].includes(error?.name)
    || ['ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'OPENROUTER_NO_IMAGE', 'GEMINI_NO_IMAGE'].includes(error?.code)
    || /^(OPENROUTER|GEMINI)_HTTP_(408|5\d\d)$/.test(error?.code)
}

async function getOpenRouterImage(payload, fetchImpl, signal) {
  const download = async (url) => {
    const response = await fetchImpl(url, { signal })
    if (!response.ok) throw Object.assign(new Error('Image download failed'), { code: 'OPENROUTER_NO_IMAGE' })
    return Buffer.from(await response.arrayBuffer())
  }
  const choice = payload?.choices?.[0]
  const images = choice?.message?.images || []
  for (const img of images) {
    const url = img?.image_url?.url || img?.url || ''
    if (url.startsWith('data:image/')) {
      const base64Data = url.split(',')[1]
      if (base64Data) return Buffer.from(base64Data, 'base64')
    } else if (url.startsWith('http')) {
      return download(url)
    }
  }
  const messageContent = choice?.message?.content
  if (Array.isArray(messageContent)) {
    for (const part of messageContent) {
      if (part?.type === 'image_url') {
        const url = part?.image_url?.url || ''
        if (url.startsWith('data:image/')) {
          const base64Data = url.split(',')[1]
          if (base64Data) return Buffer.from(base64Data, 'base64')
        } else if (url.startsWith('http')) {
          return download(url)
        }
      }
      if (part?.type === 'image' && (part?.data || part?.source?.data)) {
        return Buffer.from(part.data || part.source.data, 'base64')
      }
    }
  }
  if (Array.isArray(payload?.data)) {
    for (const item of payload.data) {
      if (item?.b64_json) return Buffer.from(item.b64_json, 'base64')
      if (item?.url) {
        return download(item.url)
      }
    }
  }
  if (typeof messageContent === 'string') {
    const dataMatch = messageContent.match(/data:image\/[a-zA-Z0-9.-]+;base64,([A-Za-z0-9+/=]+)/)
    if (dataMatch?.[1]) return Buffer.from(dataMatch[1], 'base64')
    const urlMatch = messageContent.match(/https?:\/\/[^\s"')]+\.(?:png|jpe?g|webp)/i)
    if (urlMatch?.[0]) {
      return download(urlMatch[0])
    }
  }
  return null
}

export function createApp(options = {}) {
  const now = options.now || (() => new Date())
  const dataDir = options.dataDir || process.env.DATA_DIR || path.join(root, 'data')
  const generatedDir = path.join(dataDir, 'generated')
  const uploadDir = path.join(dataDir, 'uploads')
  fsSync.mkdirSync(generatedDir, { recursive: true })
  fsSync.mkdirSync(uploadDir, { recursive: true })
  const db = options.db || createDatabase(dataDir)
  const photoEmail = createPhotoEmailService({ db, generatedDir, clock: () => now().getTime(), ...options.emailOptions })
  const fetchImpl = options.fetchImpl || globalThis.fetch
  const publicBaseUrl = (options.publicBaseUrl || process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 8787}`).replace(/\/$/, '')
  const validateCast = options.validateCast || createConfiguredCastValidator({ fetchImpl, publicBaseUrl })
  const maxUploadMb = Number(options.maxUploadMb || process.env.MAX_UPLOAD_MB || DEFAULT_MAX_UPLOAD_MB)
  const maxPixels = Number(options.maxPixels || process.env.MAX_UPLOAD_PIXELS || DEFAULT_MAX_PIXELS)
  const timeoutMs = Number(options.timeoutMs || process.env.GEMINI_TIMEOUT_MS || 150000)
  const maxQueue = Number(options.maxQueue || process.env.MAX_GENERATION_QUEUE || 2)
  const minIntervalMs = Number(options.minIntervalMs || process.env.GENERATION_MIN_INTERVAL_MS || 3000)
  const rateWindowMs = Number(options.rateWindowMs || process.env.GENERATION_RATE_WINDOW_MS || 10 * 60 * 1000)
  const rateLimit = Number(options.rateLimit || process.env.GENERATION_RATE_LIMIT || 8)
  const resultRetentionMs = Number(options.resultRetentionMs ?? process.env.RESULT_RETENTION_MS ?? DEFAULT_RESULT_RETENTION_MS)
  const downloadTtlMs = Number(options.downloadTtlMs ?? process.env.DOWNLOAD_TTL_MS ?? DEFAULT_DOWNLOAD_TTL_MS)
  const { characterMap, sceneMap } = catalogMaps()
  let active = false
  let queued = 0
  let lastStartedAt = 0
  const requestHistory = new Map()
  const previewCache = new Map()
  const pendingPreviews = new Map()

  async function cleanupExpiredResults() {
    if (!(resultRetentionMs > 0)) return 0
    const rows = db.prepare("SELECT id, image_file, thumbnail_file, created_at, expires_at FROM results WHERE NOT EXISTS (SELECT 1 FROM photo_emails e WHERE e.result_id = results.id AND e.status = 'sending')").all()
      .filter((row) => {
        const retentionExpiry = row.expires_at ? new Date(row.expires_at) : new Date(new Date(row.created_at).getTime() + resultRetentionMs)
        return Number.isFinite(retentionExpiry.getTime()) && retentionExpiry.getTime() <= now().getTime()
      })
    if (!rows.length) return 0
    const remove = db.transaction((expired) => {
      const deleteGuests = db.prepare('DELETE FROM guests WHERE result_id = ?')
      const deleteEmails = db.prepare('DELETE FROM photo_emails WHERE result_id = ?')
      const deleteResult = db.prepare('DELETE FROM results WHERE id = ?')
      for (const row of expired) {
        deleteEmails.run(row.id)
        deleteGuests.run(row.id)
        deleteResult.run(row.id)
      }
    })
    remove(rows)
    for (const row of rows) {
      previewCache.delete(row.thumbnail_file)
      previewCache.delete(galleryJpgName(row.thumbnail_file))
    }
    await Promise.all(rows.flatMap((row) => [row.image_file, row.thumbnail_file]).map(async (file) => {
      if (!/^[a-zA-Z0-9._-]+(?:-thumb)?\.(?:png|webp)$/.test(file || '')) return
      try { await fs.unlink(path.join(generatedDir, file)) } catch (error) { if (error?.code !== 'ENOENT') console.error('Expired file cleanup failed') }
    }))
    return rows.length
  }

  // Keep generated masters/thumbnails for the retention window. Token expiry
  // is intentionally independent: a QR can expire after 60 seconds while the
  // result remains available to the gallery and admin records.
  void cleanupExpiredResults().catch(() => {})
  const cleanupTimer = setInterval(() => { void cleanupExpiredResults().catch(() => {}) }, 6 * 60 * 60 * 1000)
  cleanupTimer.unref?.()

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadMb * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      if (!/^(image\/(jpeg|png|webp))$/i.test(file.mimetype)) return cb(new Error('UNSUPPORTED_IMAGE_TYPE'))
      cb(null, true)
    },
  })
  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 1)
  app.use(cors({ origin: publicBaseUrl, methods: ['GET', 'POST'], credentials: false }))
  app.use(express.json({ limit: '1mb' }))
  app.use('/assets', express.static(path.join(root, 'public', 'assets'), { maxAge: '30d', immutable: true }))

  function validateGuestPayload(body) {
    // Visitor count is optional and independent of legacy guest book data.
    if (body.people === undefined && body.guests === undefined) return null
    const people = Number(body.people)
    if (!Number.isInteger(people) || people < 1 || people > MAX_VISITORS) return `Jumlah pengunjung harus 1–${MAX_VISITORS} orang.`
    if (body.guests === undefined) return null
    const guests = safeJson(body.guests, null)
    if (!Array.isArray(guests) || guests.length !== people) return 'Data pengunjung belum lengkap.'
    for (const guest of guests) {
      if (!guest || typeof guest.name !== 'string' || !guest.name.trim() || guest.name.trim().length > 80) return 'Nama pengunjung tidak valid.'
      if (!['Perempuan', 'Laki-laki'].includes(guest.gender)) return 'Jenis kelamin pengunjung tidak valid.'
    }
    return null
  }

  async function validateImage(file) {
    if (!file) return 'Foto belum diterima server.'
    try {
      const metadata = await sharp(file.buffer, { limitInputPixels: maxPixels }).metadata()
      if (!metadata.width || !metadata.height || metadata.width * metadata.height > maxPixels) return 'Resolusi foto terlalu besar.'
      if (!['jpeg', 'png', 'webp'].includes(metadata.format)) return 'Format foto tidak didukung.'
      return null
    } catch { return 'File foto tidak valid atau rusak.' }
  }

  async function imageData(relativePath) {
    const buffer = await fs.readFile(path.join(root, relativePath))
    const optimized = await sharp(buffer).resize({ width: 1536, withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer()
    return { data: optimized.toString('base64'), mimeType: 'image/jpeg', sourceSha256: crypto.createHash('sha256').update(buffer).digest('hex') }
  }

  async function prepareGenerationReferences({ photoBuffer, character, scene }) {
    // Never fall back to promotional previews: those may contain sample people.
    // Body assets remain available for the selection UI, never as a second
    // human-bearing input to generation or its visual check.
    const required = [character.reference, scene.background]
    for (const asset of required) {
      if (!asset?.startsWith('/assets/') || !fsSync.existsSync(path.join(root, 'public', asset))) {
        throw Object.assign(new Error('Referensi tokoh atau latar kosong belum tersedia.'), { code: 'REFERENCE_MISSING' })
      }
    }
    const visitor = await sharp(photoBuffer).rotate().resize({ width: 1536, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer()
    const images = [{ data: visitor.toString('base64'), mimeType: 'image/jpeg' }, ...await Promise.all(required.map((asset) => imageData(path.join('public', asset))))]
    if (scene.backgroundSha256 && images.at(-1).sourceSha256 !== scene.backgroundSha256) {
      throw Object.assign(new Error('Latar pilihan belum siap. Silakan hubungi petugas.'), { code: 'REFERENCE_CHANGED' })
    }
    const labels = generationReferenceLabels(character, scene)
    return images.map((image, index) => ({ ...image, label: labels[index] }))
  }

  async function callGeminiModel({ model, apiKey, inputParts, aspectRatio }) {
    const response = await fetchImpl(`https://generativelanguage.googleapis.com/v1/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ role: 'user', parts: inputParts }], generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio } } }),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const raw = await response.text()
    let payload = {}
    try { payload = JSON.parse(raw) } catch { /* handled below */ }
    if (response.status === 429) {
      const retryDelay = payload?.error?.details?.find((d) => d['@type']?.includes('RetryInfo'))?.retryDelay
      throw Object.assign(new Error(`quota exceeded for ${model}`), { code: 'GEMINI_QUOTA_EXCEEDED', retryDelay, quotaError: true })
    }
    if (!response.ok) throw Object.assign(new Error(`provider request failed (${response.status})`), { code: `GEMINI_HTTP_${response.status}` })
    const image = getOutputImage(payload)
    if (!image) throw Object.assign(new Error('provider returned no image'), { code: 'GEMINI_NO_IMAGE' })
    return Buffer.from(image, 'base64')
  }

  async function generateWithGemini({ photoBuffer, sceneId, characterId, backgroundStyle, people, references: suppliedReferences }) {
    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) throw Object.assign(new Error('missing api key'), { code: 'MISSING_API_KEY' })
    const configuredModel = process.env.GEMINI_MODEL || DEFAULT_MODEL
    const scene = getSceneForCharacter(sceneId, characterId, backgroundStyle)
    const character = characterMap[characterId] || getCharacter(characterId)
    const references = suppliedReferences || await prepareGenerationReferences({ photoBuffer, character, scene })
    const prompt = buildGenerationPrompt({ scene, character, people })
    const inputParts = [
      { text: prompt },
      ...references.flatMap(({ label, data, mimeType }) => [{ text: label }, { inline_data: { mime_type: mimeType, data } }]),
    ]
    return await callGeminiModel({ model: configuredModel, apiKey, inputParts, aspectRatio: scene.outputAspectRatio })
  }

  async function generateWithOpenRouter({ photoBuffer, sceneId, characterId, backgroundStyle, people, references: suppliedReferences }) {
    const apiKey = process.env.OPENROUTER_API_KEY
    if (!apiKey) throw Object.assign(new Error('missing openrouter api key'), { code: 'MISSING_OPENROUTER_KEY' })
    const configuredModel = process.env.OPENROUTER_MODEL || process.env.AI_INFOGRAPHIC_MODEL || 'openai/gpt-image-2.5-flare'

    const scene = getSceneForCharacter(sceneId, characterId, backgroundStyle)
    const character = characterMap[characterId] || getCharacter(characterId)
    const references = suppliedReferences || await prepareGenerationReferences({ photoBuffer, character, scene })
    const prompt = buildGenerationPrompt({ scene, character, people })

    const isImagesEndpoint = configuredModel.includes('gpt-image') ||
      configuredModel.includes('flare') ||
      configuredModel.includes('sunburst') ||
      configuredModel.includes('seedream') ||
      configuredModel.includes('flux') ||
      configuredModel.includes('dall-e') ||
      process.env.OPENROUTER_ENDPOINT === 'images'

    const signal = AbortSignal.timeout(timeoutMs)
    let response
    if (isImagesEndpoint) {
      console.log(`Generating image using OpenRouter /api/v1/images (${configuredModel})...`)
      const inputReferences = references.map(({ mimeType, data }) => ({ type: 'image_url', image_url: { url: `data:${mimeType};base64,${data}` } }))

      response = await fetchImpl('https://openrouter.ai/api/v1/images', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
          'HTTP-Referer': publicBaseUrl,
          'X-Title': 'Photobooth AI Museum RA Kartini'
        },
        body: JSON.stringify({
          model: configuredModel,
          prompt: [prompt, ...references.map(({ label }) => label)].join('\n\n'),
          input_references: inputReferences,
          aspect_ratio: scene.outputAspectRatio,
          quality: 'high',
          background: 'opaque',
          n: 1
        }),
        signal
      })
    } else {
      const contentParts = [
        { type: 'text', text: prompt },
        ...references.flatMap(({ label, mimeType, data }) => [
          { type: 'text', text: label },
          { type: 'image_url', image_url: { url: `data:${mimeType};base64,${data}` } },
        ]),
      ]
      console.log(`Generating image using OpenRouter /api/v1/chat/completions (${configuredModel})...`)
      response = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
          'HTTP-Referer': publicBaseUrl,
          'X-Title': 'Photobooth AI Museum RA Kartini'
        },
        body: JSON.stringify({
          model: configuredModel,
          modalities: ['image', 'text'],
          image_config: { aspect_ratio: scene.outputAspectRatio },
          messages: [{ role: 'user', content: contentParts }]
        }),
        signal
      })
    }

    const raw = await response.text()
    let payload = {}
    try { payload = JSON.parse(raw) } catch { /* handled below */ }

    if (response.status === 402) {
      throw Object.assign(new Error(payload?.error?.message || 'Saldo OpenRouter kurang dari $1.00.'), {
        code: 'OPENROUTER_PAYMENT_REQUIRED',
        remedy: 'Top up minimal $1 di https://openrouter.ai/settings/credits untuk membuka fitur gambar.'
      })
    }
    if (response.status === 429) {
      throw Object.assign(new Error(payload?.error?.message || 'Rate limit OpenRouter tercapai.'), {
        code: 'OPENROUTER_RATE_LIMITED'
      })
    }
    if (!response.ok) {
      throw Object.assign(new Error(payload?.error?.message || `OpenRouter request failed (${response.status})`), {
        code: `OPENROUTER_HTTP_${response.status}`
      })
    }

    const imageBuffer = await getOpenRouterImage(payload, fetchImpl, signal)
    if (!imageBuffer) throw Object.assign(new Error('OpenRouter tidak mengembalikan gambar valid'), { code: 'OPENROUTER_NO_IMAGE' })
    return imageBuffer
  }

  async function fallbackImage({ photoBuffer }) {
    return sharp(photoBuffer).rotate().resize({ width: 1600, height: 1200, fit: 'cover' }).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer()
  }

  async function acquireSlot() {
    if (active || queued >= maxQueue) return false
    queued += 1
    active = true
    queued -= 1
    const wait = Math.max(0, minIntervalMs - (Date.now() - lastStartedAt))
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
    lastStartedAt = Date.now()
    return true
  }
  function releaseSlot() { active = false }

  function allowGenerationRequest(req) {
    const key = req.ip || req.socket.remoteAddress || 'unknown'
    const threshold = Date.now() - rateWindowMs
    const recent = (requestHistory.get(key) || []).filter((timestamp) => timestamp > threshold)
    if (recent.length >= rateLimit) {
      requestHistory.set(key, recent)
      return false
    }
    recent.push(Date.now())
    requestHistory.set(key, recent)
    if (requestHistory.size > 500) {
      for (const [ip, timestamps] of requestHistory) if (!timestamps.some((timestamp) => timestamp > threshold)) requestHistory.delete(ip)
    }
    return true
  }

  app.get('/api/health', (_req, res) => {
    const hasOpenRouter = Boolean(process.env.OPENROUTER_API_KEY)
    const hasGemini = Boolean(process.env.GEMINI_API_KEY)
    let mode = 'not-configured'
    if (hasOpenRouter && hasGemini) mode = 'openrouter+gemini'
    else if (hasOpenRouter) mode = 'openrouter'
    else if (hasGemini) mode = 'gemini'
    return res.json({
      ok: true,
      emailAvailable: photoEmail.available,
      mode,
      castValidation: 'required',
      openrouterCastModel: resolveCastModel('openrouter', process.env.OPENROUTER_CAST_MODEL),
      openrouterCastBackupModel: hasOpenRouter ? resolveBackupCastModel(process.env.OPENROUTER_CAST_BACKUP_MODEL) : null,
      geminiCastModel: resolveCastModel('gemini', process.env.GEMINI_CAST_MODEL),
      openrouterModel: process.env.OPENROUTER_MODEL || process.env.AI_INFOGRAPHIC_MODEL || 'openai/gpt-image-2.5-flare',
      geminiModel: process.env.GEMINI_MODEL || DEFAULT_MODEL
    })
  })
  const publicGalleryFilter = "is_public = 1 AND provider IN ('gemini', 'openrouter')" + (resultRetentionMs > 0
    ? " AND ((expires_at IS NOT NULL AND expires_at > ?) OR (expires_at IS NULL AND datetime(created_at, '+7 days') > datetime(?)))"
    : '')
  const listGallery = db.prepare(`SELECT thumbnail_file FROM results WHERE ${publicGalleryFilter} ORDER BY id DESC LIMIT ?`)
  const findGalleryImage = db.prepare(`SELECT image_file, thumbnail_file FROM results WHERE thumbnail_file = ? AND ${publicGalleryFilter}`)
  function galleryDates() {
    const current = now().toISOString()
    return resultRetentionMs > 0 ? [current, current] : []
  }
  function publicGalleryImage(file) {
    if (!/^[a-zA-Z0-9._-]+-thumb\.webp$/.test(file)) return null
    return findGalleryImage.get(file, ...galleryDates())
  }
  app.get('/api/gallery', (req, res) => {
    const limit = Math.min(Math.max(Math.floor(Number(req.query.limit) || GALLERY_LIMIT), 1), GALLERY_LIMIT)
    res.json({ items: listGallery.all(...galleryDates(), limit).map(galleryUrls) })
  })
  app.get('/api/gallery/image/:file', (req, res) => {
    const row = publicGalleryImage(req.params.file)
    if (!row) return res.status(404).send('Gambar tidak ditemukan.')
    res.type('image/webp').set('Cache-Control', 'public, max-age=604800, immutable').sendFile(path.join(generatedDir, row.thumbnail_file))
  })
  function encodeGalleryPreview(file, format) {
    const image = sharp(path.join(generatedDir, file), { limitInputPixels: maxPixels })
      .rotate().resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
    if (format === 'jpeg') return image.flatten({ background: 'white' }).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toBuffer()
    return image.webp({ quality: 90 }).toBuffer()
  }

  async function serveGalleryPreview(file, format, res) {
    const row = publicGalleryImage(file)
    res.set('Cache-Control', 'private, no-cache')
    if (!row || !/^[a-zA-Z0-9._-]+\.(png|webp)$/.test(row.image_file)) return res.sendStatus(404)
    const jpg = format === 'jpeg'
    const key = jpg ? galleryJpgName(file) : file
    let preview = previewCache.get(key)
    if (!preview) {
      let pending = pendingPreviews.get(key)
      if (!pending) {
        // Leave room for one detail request while all eight grid images are being converted.
        if (pendingPreviews.size >= GALLERY_LIMIT + (jpg ? 1 : 0)) {
          return jpg ? res.set('Retry-After', '1').sendStatus(503) : res.redirect(302, galleryUrls(row).thumbnailUrl)
        }
        pending = encodeGalleryPreview(row.image_file, format)
        // Some older results still have a thumbnail even after losing their master.
        if (jpg) pending = pending.catch(() => encodeGalleryPreview(row.thumbnail_file, format))
        pending = pending.finally(() => pendingPreviews.delete(key))
        pendingPreviews.set(key, pending)
      }
      try { preview = await pending } catch { /* Handle unavailable archives below. */ }
      if (!publicGalleryImage(file)) return res.sendStatus(404)
      if (!preview) return jpg ? res.sendStatus(404) : res.redirect(302, galleryUrls(row).thumbnailUrl)
      if (!previewCache.has(key) && previewCache.size >= GALLERY_LIMIT) previewCache.delete(previewCache.keys().next().value)
      previewCache.set(key, preview)
    }
    if (jpg) res.set('Content-Disposition', `inline; filename="foto-kartini-${key}"`)
    res.type(`image/${format}`).send(preview)
  }
  app.get('/api/gallery/preview/:file', (req, res) => serveGalleryPreview(req.params.file, 'webp', res))
  app.get('/api/gallery/jpg/:file', (req, res) => {
    const file = req.params.file
    if (!file.endsWith('.jpg')) return res.sendStatus(404)
    return serveGalleryPreview(file.slice(0, -4) + '-thumb.webp', 'jpeg', res)
  })

  function resultAvailable(row) {
    const expiry = Date.parse(row.download_expires_at || row.expires_at || '')
    return Number.isFinite(expiry) && now().getTime() < expiry + (row.continuation_used ? 0 : RESULT_CONTINUE_GRACE_MS) && (!row.expires_at || Date.parse(row.expires_at) > now().getTime())
  }
  function resultPayload(row) {
    const manifest = safeJson(row.manifest_json, null)
    const character = manifest?.character || getCharacter(row.character_id)
    // Old rows never recorded which background file was used. Keep their
    // downloads usable without attaching today's remapped asset receipt.
    const scene = manifest?.scene || { name: 'Pilihan tempat sebelumnya', location: 'Museum R.A. Kartini Rembang' }
    return {
      id: row.id,
      filename: resultFilename(row.id, path.extname(row.image_file) === '.webp' ? 'webp' : 'png'),
      character: { id: row.character_id, name: character.name },
      scene: { id: row.scene_id, name: scene.name, location: scene.location, activity: scene.activity, place: scene.place, backgroundStyle: scene.backgroundStyle, backgroundId: scene.backgroundId, backgroundAssetId: scene.backgroundAssetId },
      imageUrl: `/api/download/${row.token}`,
      ...galleryUrls(row),
      qrUrl: `${publicBaseUrl}/api/download/${row.token}`,
      provider: row.provider,
      expiresIn: `${Math.max(0, Math.ceil((Date.parse(row.download_expires_at) - now().getTime()) / 1000))} detik`,
      downloadExpiresAt: row.download_expires_at,
      retentionExpiresAt: row.expires_at,
      session: {
        extendEndpoint: `/api/results/${row.token}/extend`,
        continuationUsed: Boolean(row.continuation_used),
        graceSeconds: row.continuation_used ? 0 : RESULT_CONTINUE_GRACE_MS / 1000,
        extensionSeconds: RESULT_EXTENSION_MS / 1000,
      },
      email: { available: photoEmail.available, endpoint: `/api/results/${row.token}/email` },
    }
  }
  const generationJobs = createGenerationJobs({ db, clock: () => now().getTime(), resultPayload, resultAvailable })
  app.get('/api/generations/:id', (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    if (!generationJobs.validId(req.params.id)) return res.status(400).json({ error: 'ID permintaan tidak valid.', code: 'GENERATION_ID_INVALID' })
    const snapshot = generationJobs.read(req.params.id)
    if (snapshot.httpStatus === 200) return res.json({ status: 'complete', result: snapshot.payload })
    if (snapshot.payload.status === 'failed') return res.json(snapshot.payload)
    return res.status(snapshot.httpStatus).json(snapshot.payload)
  })

  app.post('/api/generate', (req, res, next) => {
    if (!allowGenerationRequest(req)) {
      res.set('Retry-After', String(Math.ceil(rateWindowMs / 1000)))
      return res.status(429).json({ error: 'Batas percobaan tercapai. Silakan tunggu beberapa menit.', code: 'GENERATION_RATE_LIMITED', retryable: true })
    }
    return upload.single('photo')(req, res, (uploadError) => {
    if (uploadError) {
      if (uploadError instanceof multer.MulterError && uploadError.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Ukuran foto maksimal ${maxUploadMb} MB.`, code: 'UPLOAD_TOO_LARGE', retryable: false })
      return res.status(415).json({ error: 'Pilih satu file foto JPG, PNG, atau WebP.', code: 'UPLOAD_INVALID', retryable: false })
    }
    next()
  })
  }, async (req, res) => {
    const imageError = await validateImage(req.file)
    if (imageError) return res.status(400).json({ error: imageError, code: 'PHOTO_INVALID', retryable: false })
    const { sceneId, characterId } = req.body
    const backgroundStyle = req.body.backgroundStyle === undefined ? DEFAULT_BACKGROUND_STYLE : req.body.backgroundStyle
    if (!BACKGROUND_STYLES.includes(backgroundStyle)) return res.status(400).json({ error: 'Pilih nuansa Vintage atau Warna.', code: 'BACKGROUND_STYLE_INVALID', retryable: false })
    const scene = sceneMap[sceneId] ? getSceneForCharacter(sceneId, characterId, backgroundStyle) : null; const character = characterMap[characterId]
    const characterMayUseScene = character?.sceneIds?.includes(sceneId) ?? scene?.characterIds?.includes(characterId)
    if (!scene || !character || !characterMayUseScene) return res.status(400).json({ error: 'Adegan atau tokoh tidak valid.', code: 'CONFIG_INVALID', retryable: false })
    const people = req.body.people === undefined ? null : Number(req.body.people)
    const guestError = validateGuestPayload(req.body)
    if (guestError) return res.status(400).json({ error: guestError, code: 'GUESTS_INVALID', retryable: false })
    const requestId = req.get('x-generation-id') || null
    if (requestId && !generationJobs.validId(requestId)) return res.status(400).json({ error: 'ID permintaan tidak valid.', code: 'GENERATION_ID_INVALID' })
    res.set('Cache-Control', 'private, no-store')
    if (requestId) {
      const fingerprint = crypto.createHash('sha256').update(req.file.buffer).update(JSON.stringify([sceneId, characterId, people, req.body.guests || null, backgroundStyle])).digest('hex')
      const replay = generationJobs.reserve(requestId, fingerprint)
      if (replay) return res.status(replay.httpStatus).json(replay.payload)
    }
    const reply = (code, payload) => {
      const response = requestId && code !== 200 ? { ...payload, status: 'failed' } : payload
      if (requestId && code !== 200) generationJobs.finish(requestId, code, response)
      return res.status(code).json(response)
    }
    if (!(await acquireSlot())) return reply(429, { error: 'Photobooth sedang sibuk. Silakan coba lagi sebentar.', code: 'GENERATION_BUSY', retryable: true })
    const guestList = safeJson(req.body.guests, [])
    const writtenFiles = []
    try {
      let output; let references; let provider = 'gemini'; let generationAttempted = false
      let castPlan
      try {
        references = await prepareGenerationReferences({ photoBuffer: req.file.buffer, character, scene })
        // Check the verifier before spending on an image. A retired model or
        // unreachable provider must not discard another paid photograph.
        castPlan = await validateCast.preflight?.({ provider: process.env.OPENROUTER_API_KEY ? 'openrouter' : 'gemini' })
        if (process.env.OPENROUTER_API_KEY) {
          try {
            console.log('Generating image using OpenRouter models chain...')
            generationAttempted = true
            output = await (options.generateWithOpenRouter || generateWithOpenRouter)({ photoBuffer: req.file.buffer, sceneId, characterId, backgroundStyle, people, guests: guestList, references })
            provider = 'openrouter'
          } catch (orErr) {
            console.warn('OpenRouter generation failed:', orErr?.code || orErr?.message)
            if (process.env.GEMINI_API_KEY && !uncertainGeneration(orErr)) {
              console.log('Falling back to Google Gemini direct...')
              castPlan = await validateCast.preflight?.({ provider: 'gemini' })
              output = await (options.generateWithGemini || generateWithGemini)({ photoBuffer: req.file.buffer, sceneId, characterId, backgroundStyle, people, guests: guestList, references })
              provider = 'gemini'
            } else {
              throw orErr
            }
          }
        } else {
          generationAttempted = true
          output = await (options.generateWithGemini || generateWithGemini)({ photoBuffer: req.file.buffer, sceneId, characterId, backgroundStyle, people, guests: guestList, references })
          provider = 'gemini'
        }
      } catch (error) {
        console.error('AI generation failed', error?.code || 'UNKNOWN', error?.message)
        if (generationAttempted && uncertainGeneration(error)) {
          return reply(502, {
            error: 'Layanan AI belum mengonfirmasi hasil foto. Tidak ada proses kedua yang dimulai otomatis.',
            code: 'GENERATION_UNCONFIRMED', retryable: false,
          })
        }
        if (error?.code === 'OUTPUT_VALIDATION_UNAVAILABLE') {
          console.warn('Cast validation preflight failed:', error.validationDetails || { reason: 'unknown' })
          return reply(502, { error: `Layanan pemeriksa hasil belum siap. ${generationAttempted ? 'Proses foto belum dapat dilanjutkan.' : 'Proses AI belum dimulai.'} Silakan hubungi petugas.`, code: 'OUTPUT_VALIDATION_UNAVAILABLE', retryable: true })
        }
        if (error?.code === 'OPENROUTER_PAYMENT_REQUIRED') {
          return reply(402, {
            error: 'Saldo OpenRouter kurang dari $1.00 (syarat minimum OpenRouter untuk fitur gambar). Silakan isi saldo di https://openrouter.ai/settings/credits.',
            code: 'OPENROUTER_PAYMENT_REQUIRED',
            retryable: true
          })
        }
        if (error?.quotaError) {
          const retryHint = formatRetryDelay(error.retryDelay)
          return reply(429, { error: `Kuota API Gemini untuk model image habis.${retryHint} Aktifkan billing di Google Cloud atau gunakan OpenRouter.`, code: 'GEMINI_QUOTA_EXCEEDED', retryable: true })
        }
        if (process.env.NODE_ENV !== 'production' && process.env.ALLOW_LOCAL_FALLBACK === 'true') { output = await fallbackImage({ photoBuffer: req.file.buffer }); provider = 'fallback' }
        else return reply(502, { error: error?.message || 'AI belum berhasil membuat gambar. Periksa API key, model, dan kuota lalu coba lagi.', code: error?.code || 'GENERATION_FAILED', retryable: true })
      }
      let generatedMeta
      try { generatedMeta = await sharp(output, { limitInputPixels: maxPixels }).metadata() } catch {
        return reply(502, { error: 'Hasil Gemini tidak valid.', code: 'OUTPUT_INVALID', retryable: true })
      }
      if (!generatedMeta.width || !generatedMeta.height || generatedMeta.width * generatedMeta.height > maxPixels) return reply(502, { error: 'Hasil Gemini tidak valid.', code: 'OUTPUT_INVALID', retryable: true })
      // Validate before creating any file, download token, QR or public row.
      // Rejection does not fall back to another generator or spend on a retry.
      let castValidation = null
      if (provider !== 'fallback') {
        try {
          const check = castPlan?.validate || validateCast
          castValidation = await check({ references, outputBuffer: output, character, scene, people, provider })
          if (castValidation?.version !== 'closed-cast-v1') throw new Error('Missing validation receipt')
        } catch (error) {
          const rejected = error?.code === 'OUTPUT_CAST_REJECTED'
          console.warn('Output cast validation failed:', rejected ? 'OUTPUT_CAST_REJECTED' : 'OUTPUT_VALIDATION_UNAVAILABLE', error.validationDetails || { reason: 'unknown' })
          return reply(rejected ? 422 : 502, {
            error: rejected
              ? 'Hasil belum lolos pemeriksaan tokoh dan pengunjung: ada kemungkinan orang ganda, kurang, atau tidak sesuai. Foto tidak ditampilkan. Silakan coba lagi atau hubungi petugas.'
              : 'Pemeriksaan hasil foto belum berhasil. Foto tidak ditampilkan. Silakan hubungi petugas sebelum mencoba lagi.',
            code: rejected ? 'OUTPUT_CAST_REJECTED' : 'OUTPUT_VALIDATION_UNAVAILABLE', retryable: true,
          })
        }
      }
      const token = uniqueToken(); const stem = crypto.randomBytes(16).toString('hex')
      // Keep the generated result lossless and downloadable as PNG. Gallery
      // thumbnails remain WebP to keep the public gallery lightweight.
      const imageFile = `${stem}.png`; const thumbFile = `${stem}-thumb.webp`
      const master = await sharp(output).rotate().resize({ width: 1800, withoutEnlargement: true }).png({ compressionLevel: 9, adaptiveFiltering: true }).toBuffer()
      const thumb = await sharp(master).resize({ width: 640, withoutEnlargement: true }).webp({ quality: 74 }).toBuffer()
      await fs.writeFile(path.join(generatedDir, imageFile), master); writtenFiles.push(imageFile)
      await fs.writeFile(path.join(generatedDir, thumbFile), thumb); writtenFiles.push(thumbFile)
      const createdAt = now()
      const expiresAt = resultRetentionMs > 0 ? new Date(createdAt.getTime() + resultRetentionMs).toISOString() : null
      const downloadExpiresAt = new Date(createdAt.getTime() + downloadTtlMs).toISOString()
      // Keep the actual selected asset IDs with the result. Later catalog
      // revisions must not relabel a restored photo with a different location.
      const manifest = JSON.stringify({
        version: 'single-character-v3',
        character: { id: character.id, name: character.name, faceAsset: character.reference, bodyAsset: null, revision: character.bodyReference ? '2026-11' : 'legacy' },
        generationReferenceAssets: [character.reference, scene.background],
        castValidation,
        scene: { id: scene.id, name: scene.name, location: scene.location, activity: scene.activity, place: scene.place, backgroundStyle, backgroundId: scene.backgroundId, backgroundAssetId: scene.backgroundAssetId, backgroundSha256: scene.backgroundSha256, outputAspectRatio: scene.outputAspectRatio },
        visitorCount: people,
      })
      const resultId = db.transaction(() => {
        const result = db.prepare('INSERT INTO results (token,image_file,thumbnail_file,scene_id,character_id,background_style,manifest_json,provider,is_public,created_at,expires_at,download_expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)').run(token, imageFile, thumbFile, sceneId, characterId, backgroundStyle, manifest, provider, ['gemini', 'openrouter'].includes(provider) ? 1 : 0, createdAt.toISOString(), expiresAt, downloadExpiresAt)
        const insertGuest = db.prepare('INSERT INTO guests (result_id,name,gender,created_at) VALUES (?,?,?,?)')
        guestList.forEach((guest) => insertGuest.run(result.lastInsertRowid, guest.name.trim().slice(0, 80), guest.gender, createdAt.toISOString()))
        if (requestId) generationJobs.finish(requestId, 200, { id: result.lastInsertRowid })
        return result.lastInsertRowid
      })()
      return reply(200, resultPayload(db.prepare('SELECT * FROM results WHERE id = ?').get(resultId)))
    } catch (error) {
      await Promise.all(writtenFiles.map(async (file) => { try { await fs.unlink(path.join(generatedDir, file)) } catch { /* best effort */ } }))
      console.error('Generation persistence failed', error?.code || 'UNKNOWN')
      return reply(500, { error: 'Foto belum dapat disimpan. Silakan coba lagi.', code: 'RESULT_SAVE_FAILED', retryable: true })
    } finally { releaseSlot() }
  })

  const extendResult = db.transaction((token) => {
    const row = db.prepare('SELECT id, image_file, created_at, expires_at, download_expires_at, continuation_used FROM results WHERE token = ?').get(token)
    if (!row) return { code: 404, error: 'Foto tidak ditemukan.' }
    const current = now().getTime()
    const retention = row.expires_at ? Date.parse(row.expires_at) : Infinity
    const expiry = row.download_expires_at ? Date.parse(row.download_expires_at) : row.expires_at ? Date.parse(row.expires_at) : Date.parse(row.created_at) + DEFAULT_DOWNLOAD_TTL_MS
    if (!Number.isFinite(expiry) || (row.expires_at && !Number.isFinite(retention)) || retention <= current || current >= expiry + (row.continuation_used ? 0 : RESULT_CONTINUE_GRACE_MS)) return { code: 410, error: 'Sesi foto sudah berakhir. Silakan mulai sesi baru.' }
    if (!/^[a-zA-Z0-9._-]+\.(?:png|webp)$/.test(row.image_file) || !fsSync.existsSync(path.join(generatedDir, row.image_file))) return { code: 404, error: 'Foto tidak ditemukan.' }
    // Only the initial expiry has grace. Repeated active requests return the same deadline.
    const nextExpiry = expiry > current ? expiry : Math.min(current + RESULT_EXTENSION_MS, retention)
    if (nextExpiry !== expiry) db.prepare('UPDATE results SET download_expires_at = ?, continuation_used = 1 WHERE token = ?').run(new Date(nextExpiry).toISOString(), token)
    return { code: 200, downloadExpiresAt: new Date(nextExpiry).toISOString(), continuationUsed: Boolean(row.continuation_used || nextExpiry !== expiry) }
  })
  app.post('/api/results/:token/extend', (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    const { code, ...payload } = extendResult(req.params.token)
    return res.status(code).json(payload)
  })

  app.post('/api/results/:token/email', (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    const { code, ...payload } = photoEmail.enqueue(req.params.token, req.body?.email, req.ip)
    return res.status(code).json(payload)
  })
  app.get('/api/results/:token/email', (req, res) => {
    res.set('Cache-Control', 'private, no-store')
    const { code, ...payload } = photoEmail.status(req.params.token)
    return res.status(code).json(payload)
  })

  app.get('/api/download/:token', (req, res) => {
    const row = db.prepare('SELECT id, image_file, created_at, expires_at, download_expires_at, continuation_used FROM results WHERE token = ?').get(req.params.token)
    if (!row) return res.status(404).send('Tautan foto tidak ditemukan.')
    // New rows use a 60-second token TTL. Legacy rows without the column keep
    // their old retention expiry so existing links do not break on migration.
    const expiresAt = row.download_expires_at ? new Date(row.download_expires_at) : (row.expires_at ? new Date(row.expires_at) : new Date(new Date(row.created_at).getTime() + DEFAULT_DOWNLOAD_TTL_MS))
    if (!Number.isFinite(expiresAt.getTime()) || expiresAt <= now()) return res.status(410).send('Tautan foto sudah kedaluwarsa.')
    if (!/^[a-zA-Z0-9._-]+\.(?:png|webp)$/.test(row.image_file)) return res.status(404).send('Gambar tidak ditemukan.')
    const extension = path.extname(row.image_file).toLowerCase() === '.png' ? 'png' : 'webp'
    res.type(extension).set('Content-Disposition', `inline; filename="${resultFilename(row.id, extension)}"`).set('Cache-Control', 'private, no-store').sendFile(path.join(generatedDir, row.image_file))
  })

  app.get('/api/admin/guests.csv', (req, res) => {
    const expected = process.env.ADMIN_TOKEN
    const supplied = req.get('x-admin-token') || req.get('authorization')?.replace(/^Bearer\s+/i, '')
    const expectedBytes = Buffer.from(expected || '')
    const suppliedBytes = Buffer.from(supplied || '')
    if (!expected || !supplied || expectedBytes.length !== suppliedBytes.length || !crypto.timingSafeEqual(expectedBytes, suppliedBytes)) return res.status(401).json({ error: 'Akses admin diperlukan.', code: 'ADMIN_UNAUTHORIZED' })
    const rows = db.prepare('SELECT g.name, g.gender, r.scene_id AS scene, g.created_at AS timestamp FROM guests g JOIN results r ON r.id = g.result_id ORDER BY g.id DESC').all()
    const csv = ['Nama,Jenis Kelamin,Adegan,Timestamp', ...rows.map((row) => [row.name, row.gender, row.scene, row.timestamp].map(csvEscape).join(','))].join('\n') + '\n'
    res.type('text/csv').set('Content-Disposition', 'attachment; filename="buku-tamu.csv"').send(csv)
  })

  if (process.env.NODE_ENV === 'production') { app.use(express.static(path.join(root, 'dist'))); app.use((_req, res) => res.sendFile(path.join(root, 'dist', 'index.html'))) }
  return { app, db, photoEmail, close: async () => { clearInterval(cleanupTimer); await photoEmail.close(); db.close() } }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
if (isMain) {
  const { app, close } = createApp()
  const port = Number(process.env.PORT || 8787)
  const server = app.listen(port, () => console.log(`Photobooth server listening on ${port}`))
  const shutdown = () => {
    server.close(async () => { await close(); process.exit(0) })
    setTimeout(() => process.exit(1), 40000).unref()
  }
  process.once('SIGTERM', shutdown)
  process.once('SIGINT', shutdown)
}
