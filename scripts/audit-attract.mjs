// Browser regression audit for the museum's attract screen, audio and photo recovery.
// Uses a temporary DB, synthetic provider output, and a fake camera. No paid
// generation, cast-validation request, real email, or visitor image is used.
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import express from 'express'
import sharp from 'sharp'
import { createApp } from '../server/index.js'
import { mockCastValidation } from '../test/helpers/mock-cast.js'
import { SESSION_KEY } from '../src/session-store.js'
import { ATTRACT_IDLE_MS } from '../src/attract-idle.js'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright')
const root = fileURLToPath(new URL('../', import.meta.url))
const output = path.join(root, 'output/playwright/attract')
await fs.mkdir(output, { recursive: true })
const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'museum-attract-audit-'))
const generated = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#bfa583' } }).png().toBuffer()
let current = Date.now()
let holdGeneration = false
let failGeneration = false
let releaseGeneration
const calls = []
const generate = async (args) => {
  calls.push({ characterId: args.characterId, sceneId: args.sceneId, backgroundStyle: args.backgroundStyle, photo: args.photoBuffer })
  if (holdGeneration) await new Promise((resolve) => { releaseGeneration = resolve })
  if (failGeneration) throw Object.assign(new Error('AI simulasi gagal.'), { code: 'AUDIT_PROVIDER_FAILURE' })
  return generated
}
const instance = createApp({
  dataDir: temporary,
  publicBaseUrl: 'http://127.0.0.1',
  now: () => new Date(current),
  minIntervalMs: -1,
  rateLimit: 100,
  generateWithOpenRouter: generate,
  generateWithGemini: generate,
  validateCast: mockCastValidation,
  emailOptions: { env: {}, autoStart: false },
})
instance.app.use(express.static(path.join(root, 'dist')))
const server = instance.app.listen(0, '127.0.0.1')
await new Promise((resolve) => server.once('listening', resolve))
const base = `http://127.0.0.1:${server.address().port}`
const results = []
const screenshots = []
let browser

const overlay = (page) => page.locator('.attract-screen')
const absent = async (page) => assert.equal(await overlay(page).count(), 0, 'The attract screen must stay closed')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
async function waitUntil(check, description) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await check()) return
    await sleep(50)
  }
  throw new Error(description)
}
async function session(page) {
  return page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) || 'null'), SESSION_KEY)
}
async function createContext({ width = 1920, height = 1080, touch = false, videoFailure = false, blockedPlay = false, blockedAudio = false } = {}) {
  current = Date.now()
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, permissions: ['camera'] })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.setDefaultTimeout(10000)
  await page.addInitScript(({ blockedPlay, blockedAudio }) => {
    window.__auditInputTrace = []
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'touchstart', 'touchend', 'touchcancel', 'click']) window.addEventListener(type, (event) => {
      window.__auditInputTrace.push({ type, pointerId: event.pointerId, pointerType: event.pointerType, touches: event.touches?.length, changed: event.changedTouches ? [...event.changedTouches].map((touch) => touch.identifier) : undefined })
      if (window.__auditInputTrace.length > 100) window.__auditInputTrace.shift()
    }, true)
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await original(constraints)
      window.__auditCameraStream = stream
      return stream
    }
    if (blockedAudio === 'until-gesture') {
      const play = HTMLAudioElement.prototype.play
      HTMLAudioElement.prototype.play = function () {
        if (!window.event?.isTrusted || !['click', 'pointerup', 'touchend', 'keydown', 'keyup'].includes(window.event.type)) {
          return Promise.reject(new DOMException('User interaction required', 'NotAllowedError'))
        }
        return play.call(this)
      }
    } else if (blockedAudio) {
      HTMLAudioElement.prototype.play = () => Promise.reject(new DOMException('Audio blocked', 'NotAllowedError'))
    }
    if (blockedPlay) {
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        if (this.closest('.attract-screen')) return Promise.reject(new DOMException('Simulated kiosk autoplay refusal', 'NotAllowedError'))
        return play.call(this)
      }
    }
  }, { blockedPlay, blockedAudio })
  await page.route('https://fonts.googleapis.com/**', (route) => route.abort())
  await page.route('https://fonts.gstatic.com/**', (route) => route.abort())
  if (videoFailure) await page.route('**/assets/videos/*.mp4', (route) => route.fulfill({ status: 404, body: 'Audit: missing video' }))
  await page.clock.install({ time: current })
  await page.clock.pauseAt(current + 1000)
  current += 1000
  await page.goto(base)
  await page.locator('.home').waitFor()
  const advance = async (ms) => {
    current += ms
    await page.clock.fastForward(ms)
    // Flush React effects without moving the controlled clock.
    await page.evaluate(() => Promise.resolve())
  }
  const record = async (label) => {
    const dimensions = await overlay(page).evaluate((element) => {
      const rect = element.getBoundingClientRect()
      const video = element.querySelector('video')
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth, innerHeight: window.innerHeight, objectFit: video ? getComputedStyle(video).objectFit : null }
    })
    assert.equal(dimensions.x, 0)
    assert.equal(dimensions.y, 0)
    assert.equal(Math.round(dimensions.width), width)
    assert.equal(Math.round(dimensions.height), height)
    assert.ok(dimensions.scrollWidth <= dimensions.innerWidth, 'No horizontal overflow')
    if (dimensions.objectFit) assert.equal(dimensions.objectFit, 'contain', 'The museum film is never cropped')
    const file = `${width}-${height}-${label}.png`
    await page.screenshot({ path: path.join(output, file), fullPage: false })
    screenshots.push(file)
  }
  return { context, page, errors, advance, record }
}
async function scenario(name, options, run) {
  if (process.env.AUDIT_ATTRACT_MATCH && !new RegExp(process.env.AUDIT_ATTRACT_MATCH).test(name)) return
  const f = await createContext(options)
  try {
    await run(f)
    assert.deepEqual(f.errors, [], 'No uncaught browser errors')
    results.push({ name, status: 'pass' })
    console.log(`PASS ${name}`)
  } catch (error) {
    const file = `failure-${name.replaceAll(/[^a-zA-Z0-9-]/g, '-')}.png`
    await f.page.screenshot({ path: path.join(output, file), fullPage: true }).catch(() => {})
    results.push({ name, status: 'fail', error: error.message, screenshot: file })
    throw error
  } finally {
    releaseGeneration?.()
    releaseGeneration = undefined
    holdGeneration = false
    failGeneration = false
    await f.context.close()
  }
}
async function camera(page) {
  await page.getByRole('button', { name: 'Mulai Foto', exact: true }).click()
  await page.locator('.character-card').first().click()
  await page.getByRole('button', { name: 'Pilih tempat' }).click()
  await page.locator('.scene-card').first().click()
  await page.getByRole('button', { name: /Lanjut ke foto/ }).click()
  await page.locator('.camera-screen').waitFor()
  await waitUntil(() => page.locator('.camera-stage video').evaluate((video) => video.videoWidth > 0), 'The fake camera did not start')
}

async function capture(page) {
  await camera(page)
  await page.locator('.capture-button').click()
  current += 7100
  await page.clock.runFor(7100)
  await page.locator('.confirm-screen').waitFor()
}

async function recoveryPhoto(page) {
  await capture(page)
  assert.equal(await page.locator('a[download]').count(), 0, 'No download prompt during normal confirmation')
  const bytes = await page.locator('.photo-preview img').evaluate(async (image) => {
    const response = await fetch(image.src)
    return Array.from(new Uint8Array(await response.arrayBuffer()))
  })
  const original = Buffer.from(bytes)
  assert.equal((await sharp(original).metadata()).format, 'jpeg')
  const posts = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url() === base + '/api/generate') posts.push(request.headers()['x-generation-id'])
  })
  return { original, posts }
}

async function checkOriginalDownload(page, original) {
  const link = page.getByRole('link', { name: /Simpan foto asli/i })
  assert.match(await link.getAttribute('href'), /^blob:/)
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()])
  assert.match(download.suggestedFilename(), /\.jpg$/i)
  assert.ok((await fs.readFile(await download.path())).equals(original), 'Download must exactly match the camera JPEG')
  await download.delete()
}

const submit = (page) => page.getByRole('button', { name: /^Buat foto kenangan/ }).click()
const retry = (page) => page.getByRole('button', { name: /^Coba lagi/i })
const disconnect = (route) => route.abort('internetdisconnected')

async function checkAudio(page, advance, level) {
  const track = page.locator('audio')
  assert.equal(await track.count(), 1, 'One soundtrack across all screens')
  if (level) await waitUntil(() => track.evaluate((a) => a.loop && !a.paused && a.readyState >= 2 && a.currentTime > 0), 'MP3 did not play')
  await advance(800)
  const state = await track.evaluate((a) => ({ volume: a.volume, paused: a.paused }))
  assert.equal(state.paused, level === 0)
  assert.ok(Math.abs(state.volume - level) < 0.001, `Expected volume ${level}, got ${state.volume}`)
}

// Playwright's virtual clock drives the UI, while Web Audio uses its own
// clock. Observe the actual buffer starts instead of waiting for wall time.
async function watchCameraSounds(page) {
  await page.evaluate(() => {
    window.__cameraCues = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      const music = document.querySelector('audio')
      const samples = this.buffer.getChannelData(0)
      const rises = samples.reduce((n, v, i) => n + (v > 0 && samples[i - 1] <= 0 ? 1 : 0), 0)
      window.__cameraCues.push({
        at: Date.now(),
        quiet: music.paused && music.volume === 0,
        kind: this.buffer.duration > 0.15 ? 'click' : rises > 100 ? 'high' : 'beep',
        peak: Math.max(...samples.map(Math.abs)),
      })
      return start.apply(this, args)
    }
  })
  return () => page.evaluate(() => window.__cameraCues)
}

try {
  browser = await chromium.launch({
    ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}),
    headless: true,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  })

  await scenario('soundtrack follows gallery, session, camera, privacy reset, idle film and wake', {}, async ({ page, advance }) => {
    const track = page.locator('audio')
    await checkAudio(page, advance, 0.2)
    await track.evaluate((a) => {
      a.currentTime = 15
      a.addEventListener('pause', () => { window.__galleryPaused = true }, { once: true })
    })
    await page.locator('.home-gallery').click()
    await page.getByRole('button', { name: 'Tutup galeri', exact: true }).click()
    await page.locator('.gallery-modal').waitFor({ state: 'detached' })
    await checkAudio(page, advance, 0.2)
    await page.locator('.home-gallery').click()
    await page.locator('.gallery-modal').waitFor()
    await checkAudio(page, advance, 0.2)
    await advance(45000)
    await page.locator('.gallery-modal').waitFor({ state: 'detached' })
    await checkAudio(page, advance, 0.2)
    assert.ok(await track.evaluate((a) => !window.__galleryPaused && a.currentTime >= 15), 'Neither gallery close should stop or restart music')
    await camera(page)
    await checkAudio(page, advance, 0)
    assert.ok(await track.evaluate((a) => a.currentTime >= 15), 'Resume instead of repeating the intro')
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    assert.ok(await track.evaluate((a) => a.paused))
    await page.evaluate(() => {
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await checkAudio(page, advance, 0)
    await advance(120000)
    await page.locator('.home').waitFor()
    await checkAudio(page, advance, 0.2)
    await advance(180000)
    await overlay(page).waitFor()
    await waitUntil(() => overlay(page).locator('video').evaluate((v) => v.muted && !v.paused && v.currentTime > 0), 'Muted film did not start')
    await checkAudio(page, advance, 0)
    const position = await track.evaluate((a) => a.currentTime)
    await advance(ATTRACT_IDLE_MS)
    await checkAudio(page, advance, 0)
    assert.equal(await track.evaluate((a) => a.currentTime), position)
    await page.mouse.click(50, 50)
    await overlay(page).waitFor({ state: 'detached' })
    await checkAudio(page, advance, 0.2)
    assert.ok(await track.evaluate((a) => a.currentTime) >= position, 'Wake should resume the paused track')
  })

  await scenario('soundtrack starts on a plain home tap when autoplay is blocked', { blockedAudio: 'until-gesture', touch: true }, async ({ page, advance }) => {
    assert.ok(await page.locator('audio').evaluate((a) => a.paused))
    await page.locator('.home-museum-art').tap()
    await checkAudio(page, advance, 0.2)
    await page.locator('.home').waitFor()
    await absent(page)
  })

  await scenario('soundtrack unlocks on the first wake tap without pressing a home button', { blockedAudio: 'until-gesture', touch: true }, async ({ page, advance }) => {
    const button = await page.locator('.home-start').boundingBox()
    await advance(ATTRACT_IDLE_MS)
    await overlay(page).waitFor()
    await checkAudio(page, advance, 0)
    await page.touchscreen.tap(button.x + 30, button.y + 20)
    await overlay(page).waitFor({ state: 'detached' })
    await checkAudio(page, advance, 0.2)
    await page.locator('.home').waitFor()
    assert.equal(await page.locator('.character-screen').count(), 0)
  })

  await scenario('camera plays one cue per digit and one click per valid shot, including retakes', {}, async ({ page, advance }) => {
    const readCues = await watchCameraSounds(page)
    await camera(page)
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt) {
        await page.getByRole('button', { name: /Ambil ulang/ }).click()
        await waitUntil(() => page.locator('.camera-stage video').evaluate((v) => v.videoWidth > 0), 'Camera did not restart')
      }
      await page.locator('.capture-button').click()
      for (let digit = 7; digit >= 1; digit--) {
        assert.equal(await page.locator('.camera-countdown').textContent(), String(digit))
        assert.equal((await readCues()).length, attempt * 8 + 8 - digit)
        await advance(1000)
      }
      await page.locator('.confirm-screen').waitFor()
      const cues = (await readCues()).slice(attempt * 8)
      assert.deepEqual(cues.map((c) => c.kind), [...Array(6).fill('beep'), 'high', 'click'])
      assert.deepEqual(cues.map((c) => c.at - cues[0].at), [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000])
      assert.ok(cues.every((c) => c.quiet && c.peak > 0 && c.peak < 0.5))
      await checkAudio(page, advance, 0.2)
    }
  })

  await scenario('cancelled countdowns and failed captures never play the shutter', {}, async ({ page, advance }) => {
    const readCues = await watchCameraSounds(page)
    await camera(page)
    const start = page.locator('.capture-button')
    await start.click()
    await advance(1000)
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await advance(8000)
    assert.equal((await readCues()).length, 2)
    await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = (done) => done(null) })
    await start.click()
    current += 7100
    await page.clock.runFor(7100)
    await page.locator('.camera-screen .error-message').waitFor()
    assert.equal((await readCues()).length, 9)
    await start.click()
    await page.locator('.camera-screen .back-button').click()
    await advance(8000)
    assert.equal((await readCues()).length, 10)
    await page.getByRole('button', { name: /Lanjut ke foto/ }).click()
    await start.click()
    await page.evaluate(() => window.__auditCameraStream.getVideoTracks()[0].dispatchEvent(new Event('ended')))
    await page.locator('.camera-start').waitFor()
    await advance(8000)
    const cues = await readCues()
    assert.equal(cues.length, 11)
    assert.ok(!cues.some((c) => c.kind === 'click'))
    assert.equal(await page.locator('.confirm-screen').count(), 0)
  })

  await scenario('a late JPEG cannot trigger a click after leaving the tab', {}, async ({ page }) => {
    const readCues = await watchCameraSounds(page)
    await camera(page)
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.toBlob = (done) => { window.__finishCapture = done }
    })
    await page.locator('.capture-button').click()
    current += 7100
    await page.clock.runFor(7100)
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
      window.__finishCapture(new Blob(['delayed'], { type: 'image/jpeg' }))
    })
    assert.equal((await readCues()).length, 7)
    assert.ok(await page.locator('.capture-button').isEnabled())
  })

  await scenario('camera still captures when Web Audio is unavailable', {}, async ({ page }) => {
    await page.evaluate(() => { window.AudioContext = undefined })
    await capture(page)
  })

  await scenario('soundtrack refusal leaves camera and idle film usable', { blockedAudio: true }, async ({ page, advance }) => {
    await camera(page)
    await advance(120001)
    await page.locator('.home').waitFor()
    await advance(180000)
    await overlay(page).waitFor()
    await waitUntil(() => overlay(page).locator('video').evaluate((v) => !v.paused && v.currentTime > 0), 'MP4 should play without music')
    assert.ok(await page.locator('audio').evaluate((a) => a.paused))
  })

  await scenario('a missing soundtrack does not block navigation or retry on every tap', { blockedAudio: 'until-gesture' }, async ({ page, advance }) => {
    let attempts = 0
    await page.route('**/assets/audio/*.mp3', (route) => {
      attempts++
      return route.fulfill({ status: 404, body: 'Missing soundtrack' })
    })
    await page.locator('.home-start').click()
    await waitUntil(() => page.locator('audio').evaluate((a) => !!a.error), 'Expected MP3 failure')
    await page.locator('.character-card').first().click()
    await page.getByRole('button', { name: 'Pilih tempat' }).click()
    await page.locator('.scene-card').first().waitFor()
    assert.equal(attempts, 1)
    await advance(120001)
    await page.locator('.home').waitFor()
    await page.unroute('**/assets/audio/*.mp3')
    await page.locator('.home-start').click()
    await checkAudio(page, advance, 0.2)
  })

  await scenario('five-minute boundary, real video playback, loop and pointer wake', {}, async ({ page, advance, record }) => {
    const button = await page.getByRole('button', { name: 'Mulai Foto', exact: true }).boundingBox()
    await advance(ATTRACT_IDLE_MS - 1)
    await absent(page)
    await advance(1)
    await overlay(page).waitFor()
    const media = page.locator('.attract-screen video')
    await media.waitFor({ state: 'attached' })
    const config = await media.evaluate((video) => ({ loop: video.loop, muted: video.muted, playsInline: video.playsInline, autoplay: video.autoplay, preload: video.preload, src: video.getAttribute('src') }))
    assert.equal(config.loop, true)
    assert.equal(config.muted, true)
    assert.equal(config.playsInline, true)
    assert.equal(config.autoplay, true)
    assert.match(config.src, /^\/assets\/videos\/.+\.mp4$/)
    await waitUntil(() => media.evaluate((video) => !video.paused && video.currentTime > 0 && video.readyState >= 2), 'The real MP4 did not play')
    const firstTime = await media.evaluate((video) => video.currentTime)
    await sleep(350)
    assert.ok(await media.evaluate((video) => video.currentTime) > firstTime, 'Video playback advances')
    await media.evaluate((video) => { video.currentTime = Math.max(0, video.duration - 0.2) })
    await waitUntil(() => media.evaluate((video) => !video.paused && !video.ended && video.currentTime < 1), 'The film did not loop back to its beginning')
    assert.equal(await page.locator('.kiosk-content').getAttribute('aria-hidden'), 'true')
    assert.equal(await page.locator('.kiosk-content').evaluate((element) => element.inert), true)
    const src = await media.getAttribute('src')
    const range = await fetch(base + src, { headers: { Range: 'bytes=0-1023' } })
    assert.equal(range.status, 206, 'Production video serving supports byte ranges')
    assert.equal((await range.arrayBuffer()).byteLength, 1024)
    await record('video-playing')
    await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2)
    await overlay(page).waitFor({ state: 'detached' })
    await advance(500)
    await page.locator('.home').waitFor()
    await sleep(350)
    assert.equal(await page.locator('.character-screen').count(), 0, 'Wake click cannot press the underlying start button')
    await page.getByRole('button', { name: 'Mulai Foto', exact: true }).click()
    await page.locator('.character-screen').waitFor()
  })

  await scenario('human wheel and key activity reset the deadline, pointer movement does not', {}, async ({ page, advance }) => {
    await advance(240000)
    await page.mouse.wheel(0, 120)
    await advance(240000)
    await absent(page)
    await page.keyboard.press('ArrowDown')
    await advance(ATTRACT_IDLE_MS - 1)
    await absent(page)
    await page.mouse.move(50, 50)
    await advance(1)
    await overlay(page).waitFor()
    await page.keyboard.press('Enter')
    await overlay(page).waitFor({ state: 'detached' })
    assert.equal(await page.locator('.character-screen').count(), 0, 'Keyboard wake cannot activate the focused start button')
  })

  await scenario('mixed held pointer and key retain the wake shield until every input is released', {}, async ({ page, advance }) => {
    const button = await page.getByRole('button', { name: 'Mulai Foto', exact: true }).boundingBox()
    await advance(ATTRACT_IDLE_MS)
    await overlay(page).waitFor()
    await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2)
    await page.mouse.down()
    await page.keyboard.down('Space')
    await page.mouse.up()
    await overlay(page).waitFor({ state: 'detached' })
    await advance(1000)
    assert.equal(await page.locator('.attract-wake-shield').count(), 1, 'The still-held key keeps the wake shield active')
    assert.equal(await page.locator('.kiosk-content').evaluate((element) => element.inert), true)
    assert.equal(await page.locator('.character-screen').count(), 0)
    await page.keyboard.up('Space')
    await advance(500)
    assert.equal(await page.locator('.attract-wake-shield').count(), 0)
    assert.equal(await page.locator('.kiosk-content').evaluate((element) => element.inert), false)
    assert.equal(await page.locator('.character-screen').count(), 0, 'Releasing the last key cannot activate the start button')
    await page.getByRole('button', { name: 'Mulai Foto', exact: true }).click()
    await page.locator('.character-screen').waitFor()
  })

  await scenario('two-finger wake keeps the shield until both native touches end', { touch: true }, async ({ context, page, advance }) => {
    const button = await page.getByRole('button', { name: 'Mulai Foto', exact: true }).boundingBox()
    await advance(ATTRACT_IDLE_MS)
    await overlay(page).waitFor()
    const cdp = await context.newCDPSession(page)
    const first = { x: button.x + button.width / 2, y: button.y + button.height / 2, id: 1, radiusX: 2, radiusY: 2, force: 1 }
    const second = { ...first, x: first.x + 50, id: 2 }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [first, second] })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [second] })
    await overlay(page).waitFor({ state: 'detached' })
    await advance(1000)
    assert.equal(await page.locator('.attract-wake-shield').count(), 1, 'One held finger still protects the underlying UI')
    assert.equal(await page.locator('.kiosk-content').evaluate((element) => element.inert), true)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await advance(500)
    assert.equal(await page.locator('.attract-wake-shield').count(), 0, JSON.stringify(await page.evaluate(() => window.__auditInputTrace)))
    assert.equal(await page.locator('.kiosk-content').evaluate((element) => element.inert), false)
    assert.equal(await page.locator('.character-screen').count(), 0, 'Neither finger activates an underlying start button')
    await cdp.detach()
  })

  await scenario('repeated stalled and waiting events cannot postpone the twelve-second fallback', {}, async ({ page, advance }) => {
    await advance(ATTRACT_IDLE_MS)
    await overlay(page).waitFor()
    const media = page.locator('.attract-screen video')
    await waitUntil(() => media.evaluate((video) => !video.paused && video.readyState >= 2), 'The source film never started before the stall fixture')
    await media.evaluate((video) => { video.pause(); video.dispatchEvent(new Event('stalled')) })
    await advance(4000)
    await media.evaluate((video) => video.dispatchEvent(new Event('waiting')))
    await advance(4000)
    await media.evaluate((video) => video.dispatchEvent(new Event('stalled')))
    await advance(3999)
    await media.evaluate((video) => video.dispatchEvent(new Event('waiting')))
    assert.equal(await page.locator('.attract-fallback').count(), 0, 'Fallback must not run before twelve seconds without frame progress')
    await advance(1)
    await page.locator('.attract-fallback').waitFor()
    assert.equal(await media.count(), 0)
    assert.ok((await overlay(page).textContent()).includes('Sentuh layar untuk mulai foto'))
  })

  await scenario('network stalls do not replace buffered video while its frames keep progressing', {}, async ({ page, advance }) => {
    await advance(ATTRACT_IDLE_MS)
    await overlay(page).waitFor()
    const media = page.locator('.attract-screen video')
    await waitUntil(() => media.evaluate((video) => !video.paused && video.readyState >= 2), 'The source film never started before the buffered-progress fixture')
    // Isolate a progressing media timeline from wall-clock playback. This
    // exercises the progress-based watchdog without waiting 24 real seconds.
    await media.evaluate((video) => {
      video.pause()
      window.__auditBufferedVideoTime = video.currentTime
      Object.defineProperty(video, 'currentTime', { configurable: true, get: () => window.__auditBufferedVideoTime })
      video.dispatchEvent(new Event('stalled'))
    })
    for (let index = 0; index < 6; index += 1) {
      await advance(4000)
      await media.evaluate((video) => {
        window.__auditBufferedVideoTime += 4
        video.dispatchEvent(new Event('timeupdate'))
        video.dispatchEvent(new Event('stalled'))
      })
      assert.equal(await page.locator('.attract-fallback').count(), 0, 'Advancing buffered frames stay on the film despite network-stalled notifications')
    }
    assert.equal(await media.count(), 1)
  })

  await scenario('privacy reset after two minutes preserves the original five-minute deadline', {}, async ({ page, advance }) => {
    await page.getByRole('button', { name: 'Mulai Foto', exact: true }).click()
    await page.locator('.character-screen').waitFor()
    await advance(120001)
    await page.locator('.home').waitFor()
    assert.equal(await session(page), null, 'The abandoned private session is cleared')
    await absent(page)
    await advance(179998)
    await absent(page)
    await advance(1)
    await overlay(page).waitFor()
  })

  await scenario('abandoned camera is stopped before the video can appear', {}, async ({ page, advance }) => {
    await camera(page)
    await advance(120001)
    await page.locator('.home').waitFor()
    assert.equal(await page.evaluate(() => window.__auditCameraStream.getTracks().every((track) => track.readyState === 'ended')), true)
    assert.equal(await session(page), null)
    await advance(180000)
    await overlay(page).waitFor()
  })

  await scenario('generation and active result QR are protected and return starts a fresh idle window', {}, async ({ page, advance }) => {
    const readCues = await watchCameraSounds(page)
    await capture(page)
    holdGeneration = true
    const before = calls.length
    await submit(page)
    await page.locator('.generating').waitFor()
    await waitUntil(() => Promise.resolve(calls.length === before + 1), 'The fake generation did not start')
    await checkAudio(page, advance, 0.2)
    await advance(ATTRACT_IDLE_MS * 2)
    await absent(page)
    assert.equal(await page.locator('.generating').count(), 1)
    releaseGeneration()
    releaseGeneration = undefined
    holdGeneration = false
    await page.locator('.result').waitFor()
    await checkAudio(page, advance, 0.2)
    await absent(page)
    await advance(30000)
    await absent(page)
    assert.equal(await page.locator('.result').count(), 1, 'The active QR remains visible')
    assert.equal((await readCues()).length, 8, 'No camera sounds during AI or QR countdown')
    await page.getByRole('button', { name: /Mulai sesi baru/ }).click()
    await page.locator('.home').waitFor()
    await advance(ATTRACT_IDLE_MS - 1)
    await absent(page)
    await advance(1)
    await overlay(page).waitFor()
    assert.equal(calls.length, before + 1, 'The screensaver never triggers a new generation')
  })

  await scenario('generation failure returns to a usable confirmation and rearms the idle deadline', {}, async ({ page, advance }) => {
    await capture(page)
    holdGeneration = true
    failGeneration = true
    const before = calls.length
    await submit(page)
    await page.locator('.generating').waitFor()
    await waitUntil(() => Promise.resolve(calls.length > before), 'The held generation did not start')
    await advance(ATTRACT_IDLE_MS * 2)
    await absent(page)
    holdGeneration = false
    releaseGeneration()
    releaseGeneration = undefined
    await page.locator('.confirm-screen').waitFor()
    assert.equal(await page.locator('.confirm-screen .error-message').count(), 1)
    await absent(page)
    await advance(ATTRACT_IDLE_MS - 1)
    await absent(page)
    await advance(1)
    await overlay(page).waitFor()
  })

  await scenario('recovery after a failed retake write never restores the earlier JPEG', {}, async ({ page }) => {
    await capture(page)
    assert.equal((await session(page)).photoCached, true)
    await page.getByRole('button', { name: /Ambil ulang/ }).click()
    await waitUntil(() => page.locator('.camera-stage video').evaluate((v) => v.videoWidth > 0), 'Camera did not restart')
    await page.evaluate(() => {
      Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Storage unavailable', 'SecurityError') } })
    })
    await page.locator('.capture-button').click()
    current += 7100
    await page.clock.runFor(7100)
    await page.locator('.confirm-screen').waitFor()
    assert.equal((await session(page)).photoCached, false)
    await page.reload()
    await page.locator('.camera-screen').waitFor()
    await page.getByRole('alert').waitFor()
    assert.equal(await page.locator('img[src^="blob:"], a[download]').count(), 0)
  })

  await scenario('recovery of a slow job can check status and finish without resubmitting', {}, async ({ page, advance }) => {
    const { posts, original } = await recoveryPhoto(page)
    const before = calls.length
    holdGeneration = true
    await submit(page)
    await waitUntil(() => Promise.resolve(calls.length > before), 'Provider did not start')
    const id = (await session(page)).requestId
    await advance(361000)
    const status = page.getByRole('button', { name: 'Periksa status' })
    await status.waitFor()
    await page.reload()
    await status.waitFor()
    await status.click()
    await checkOriginalDownload(page, original)
    assert.deepEqual(posts, [id])
    assert.equal(calls.length, before + 1)
    await page.getByRole('button', { name: 'Selesai' }).click()
    await page.locator('.home').waitFor()
    releaseGeneration()
    releaseGeneration = undefined
    await waitUntil(() => Promise.resolve(instance.db.prepare('SELECT status FROM generation_jobs WHERE id = ?').get(id)?.status === 'complete'), 'Previous job did not finish')
    assert.equal(await session(page), null)
  })

  await scenario('recovery isolates consecutive visitors choosing the same scene and character', {}, async ({ page }) => {
    const before = calls.length
    const { posts } = await recoveryPhoto(page)
    await submit(page)
    await page.locator('.result').waitFor()
    const first = await session(page)
    await page.getByRole('button', { name: /Mulai sesi baru/ }).click()
    await page.locator('.home').waitFor()
    await capture(page)
    await submit(page)
    await page.locator('.result').waitFor()
    const second = await session(page)
    assert.equal(first.characterId, second.characterId)
    assert.equal(first.sceneId, second.sceneId)
    assert.equal(first.backgroundStyle, second.backgroundStyle)
    assert.notEqual(first.id, second.id)
    assert.notEqual(first.requestId, second.requestId)
    assert.deepEqual(posts, [first.requestId, second.requestId])
    assert.notEqual(first.result.imageUrl, second.result.imageUrl)
    assert.notEqual(first.result.qrUrl, second.result.qrUrl)
    assert.equal(calls.length, before + 2)
  })

  await scenario('recovery ignores a late POST reply after Selesai and a new visitor', {}, async ({ page, advance }) => {
    const before = calls.length
    const { posts } = await recoveryPhoto(page)
    // Delay delivery after the server has finished, even if the kiosk aborts fetch.
    await page.evaluate(() => {
      const send = window.fetch
      window.fetch = async (url, options) => {
        if (url !== '/api/generate') return send(url, options)
        window.fetch = send
        const response = await send(url, options)
        const data = await response.json()
        return new Promise((resolve) => {
          window.__releaseReply = () => {
            resolve(Response.json(data, { status: response.status }))
            return data.imageUrl
          }
        })
      }
    })
    await page.route('**/api/generations/**', disconnect)
    await submit(page)
    await waitUntil(() => page.evaluate(() => Boolean(window.__releaseReply)), 'First result was not ready')
    await advance(1100)
    await page.locator('.generation-recovery').getByRole('button', { name: 'Selesai' }).click()
    await page.locator('.home').waitFor()
    await page.unroute('**/api/generations/**')
    await capture(page)
    const visitor = await session(page)
    const previous = await page.evaluate(() => window.__releaseReply())
    assert.ok(previous)
    await advance(500)
    assert.equal(await page.locator('.result, .generation-recovery').count(), 0)
    assert.equal((await session(page)).id, visitor.id)
    await submit(page)
    await page.locator('.result').waitFor()
    assert.notEqual((await session(page)).result.imageUrl, previous)
    assert.equal(new Set(posts).size, 2)
    assert.equal(calls.length, before + 2)
  })

  await scenario('recovery of an expired result allows original download and finish only', {}, async ({ page, advance }) => {
    const before = calls.length
    const { original, posts } = await recoveryPhoto(page)
    await page.route('**/api/generate', async (route) => {
      await route.fetch()
      await route.abort('connectionreset')
    })
    await page.route('**/api/generations/**', (route) => route.fulfill({ status: 410, json: { code: 'RESULT_EXPIRED' } }))
    await submit(page)
    await page.locator('.generation-recovery').waitFor()
    await advance(1100)
    await page.getByRole('heading', { name: /Waktu QR sudah habis/i }).waitFor()
    assert.equal(await retry(page).count(), 0)
    await checkOriginalDownload(page, original)
    await page.getByRole('button', { name: 'Selesai' }).click()
    await page.locator('.home').waitFor()
    assert.equal(posts.length, 1)
    assert.equal(calls.length, before + 1)
  })

  await scenario('recovery before upload keeps the original offline and retries one ID after reload', { width: 1366, height: 768 }, async ({ context, page }) => {
    const { original, posts } = await recoveryPhoto(page)
    const before = calls.length
    await page.route('**/api/generate', disconnect, { times: 1 })
    await submit(page)
    await page.locator('.generation-recovery').waitFor()
    const id = (await session(page)).requestId
    assert.ok(id)
    assert.deepEqual(posts, [id])
    await context.setOffline(true)
    for (const [width, height] of [[1366, 768], [1080, 1920], [390, 844]]) {
      await page.setViewportSize({ width, height })
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.documentElement.scrollHeight <= innerHeight)
      assert.ok(fits, 'Recovery controls must fit ' + width + 'x' + height)
      const file = width + '-' + height + '-recovery.png'
      await page.screenshot({ path: path.join(output, file) })
      screenshots.push(file)
    }
    await page.setViewportSize({ width: 1366, height: 768 })
    await checkOriginalDownload(page, original)
    await context.setOffline(false)
    await page.reload()
    await page.locator('.generation-recovery').waitFor()
    assert.equal((await session(page)).requestId, id)
    assert.equal(calls.length, before)
    assert.deepEqual(posts, [id], 'Reconnection and reload must not submit the photo')
    await retry(page).dblclick()
    await page.locator('.result').waitFor()
    assert.deepEqual(posts, [id, id], 'A double tap retries the missing upload only once')
    assert.equal(calls.length, before + 1)
    assert.ok(calls.at(-1).photo.equals(original), 'Retry uses the original image from the same tab')
  })

  await scenario('recovery does not treat a proxy 404 as evidence that an upload is missing', {}, async ({ page, advance }) => {
    const { posts } = await recoveryPhoto(page)
    const before = calls.length
    await page.route('**/api/generate', disconnect)
    await page.route('**/api/generations/**', (route) => route.fulfill({ status: 404, contentType: 'text/html', body: 'Proxy unavailable' }))
    await submit(page)
    await page.locator('.generation-recovery').waitFor()
    const id = (await session(page)).requestId
    const [response] = await Promise.all([page.waitForResponse(base + '/api/generations/' + id), retry(page).click()])
    assert.equal(response.status(), 404)
    await response.finished()
    await advance(3000)
    await page.locator('.generation-recovery').waitFor()
    assert.deepEqual(posts, [id], 'A retry needs an explicit GENERATION_NOT_FOUND from the application')
    assert.equal((await session(page)).requestId, id)
    assert.equal(calls.length, before)
  })

  await scenario('recovery after ten seconds of stalled upload only resends on explicit action', {}, async ({ page, advance }) => {
    const { posts, original } = await recoveryPhoto(page)
    const before = calls.length
    await page.route('**/api/generate', () => {}, { times: 1 })
    await submit(page)
    const id = (await session(page)).requestId
    await advance(9999)
    assert.equal(await page.locator('.generation-recovery').count(), 0)
    await advance(1)
    await page.locator('.generation-recovery').waitFor()
    await checkOriginalDownload(page, original)
    assert.deepEqual(posts, [id])
    await retry(page).click()
    await page.locator('.result').waitFor()
    assert.deepEqual(posts, [id, id])
    assert.equal(calls.length, before + 1)
  })

  await scenario('recovery while an accepted job runs only checks status and waits for the original result', {}, async ({ page, advance }) => {
    const { posts } = await recoveryPhoto(page)
    const before = calls.length
    holdGeneration = true
    await page.route('**/api/generations/**', disconnect)
    await submit(page)
    await waitUntil(() => Promise.resolve(calls.length > before), 'Provider did not start')
    const id = (await session(page)).requestId
    await advance(1100)
    await page.locator('.generation-recovery').waitFor()
    await page.unroute('**/api/generations/**')
    await retry(page).click()
    await page.locator('.generating-message').waitFor()
    releaseGeneration()
    releaseGeneration = undefined
    await page.locator('.result').waitFor()
    assert.deepEqual(posts, [id])
    assert.equal(calls.length, before + 1)
  })

  await scenario('recovery preserves an uncertain provider decision across reload and permits local download', {}, async ({ page }) => {
    const { original, posts } = await recoveryPhoto(page)
    const before = calls.length
    await page.route('**/api/generate', (route) => route.fulfill({ status: 502, json: {
      status: 'failed', code: 'GENERATION_UNCONFIRMED', error: 'Provider timeout', retryable: false,
    } }))
    await submit(page)
    await page.getByRole('heading', { name: /Hasil belum terkonfirmasi/ }).waitFor()
    await page.reload()
    await page.getByRole('heading', { name: /Hasil belum terkonfirmasi/ }).waitFor()
    await checkOriginalDownload(page, original)
    assert.equal(await retry(page).count(), 0)
    assert.equal(posts.length, 1)
    assert.equal(calls.length, before)
  })

  for (const manual of [false, true]) {
    await scenario(`recovery after lost reply uses status only on ${manual ? 'manual retry' : 'automatic polling'}`, {}, async ({ page, advance }) => {
      const { posts } = await recoveryPhoto(page)
      const before = calls.length
      await page.route('**/api/generate', async (route) => {
        await route.fetch() // Server completed the real local job. Lose just its reply.
        await route.abort('connectionreset')
      })
      await page.route('**/api/generations/**', disconnect)
      await submit(page)
      await page.locator('.generation-recovery').waitFor()
      assert.equal(calls.length, before + 1)
      const id = (await session(page)).requestId
      await page.unroute('**/api/generations/**')
      if (manual) await retry(page).click()
      else await advance(10000)
      await page.locator('.result').waitFor()
      assert.deepEqual(posts, [id])
      assert.equal(calls.length, before + 1, 'A lost response cannot spend a second generation')
    })
  }

  await scenario('recovery after confirmed provider failure lets the visitor retry with the same JPG', {}, async ({ page }) => {
    const { original, posts } = await recoveryPhoto(page)
    failGeneration = true
    await submit(page)
    await page.locator('.confirm-screen .error-message').waitFor()
    await checkOriginalDownload(page, original)
    const afterFailure = calls.length
    failGeneration = false
    await retry(page).dblclick()
    await page.locator('.result').waitFor()
    assert.equal(posts.length, 2)
    assert.ok(posts[0] && posts[1] && posts[0] !== posts[1], 'Only a terminal failure permits a fresh generation ID')
    assert.equal(calls.length, afterFailure + 1)
    assert.ok(calls.at(-1).photo.equals(original))
  })

  await scenario('recovery of a missing result image downloads the original and retries only the image', {}, async ({ page }) => {
    const { original, posts } = await recoveryPhoto(page)
    const before = calls.length
    await page.route('**/api/download/*', disconnect)
    await submit(page)
    const photo = page.locator('.polaroid')
    const reload = photo.getByRole('button', { name: /Muat ulang hasil/i })
    await reload.waitFor()
    await checkOriginalDownload(page, original)
    await page.unroute('**/api/download/*')
    await reload.click()
    const result = photo.getByRole('img', { name: 'Hasil foto kenangan' })
    await result.waitFor()
    await result.evaluate((image) => image.decode())
    assert.equal(await photo.locator('a[download]').count(), 0)
    assert.equal(posts.length, 1)
    assert.equal(calls.length, before + 1)
  })

  for (const manual of [false, true]) {
    await scenario(`recovery clears private session on ${manual ? 'Selesai' : 'two minutes of inactivity'}`, {}, async ({ page, advance }) => {
      await capture(page)
      const before = calls.length
      await page.route('**/api/generate', disconnect)
      await page.route('**/api/generations/**', disconnect)
      await submit(page)
      const recovery = page.locator('.generation-recovery')
      await recovery.waitFor()
      if (manual) await recovery.getByRole('button', { name: /Selesai/i }).click()
      else {
        await advance(106000)
        await page.getByText(/\d+\s*detik/i).waitFor()
        await advance(14001)
      }
      await page.locator('.home').waitFor()
      assert.equal(await session(page), null)
      assert.equal(await page.locator('img[src^="blob:"], a[download]').count(), 0)
      await page.reload()
      await page.locator('.home').waitFor()
      assert.equal(calls.length, before)
    })
  }

  await scenario('visibility handler pauses playback and rearms five minutes on return', {}, async ({ page, advance }) => {
    await advance(ATTRACT_IDLE_MS)
    await overlay(page).waitFor()
    await page.evaluate(() => {
      window.__auditAttractVideo = document.querySelector('.attract-screen video')
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await overlay(page).waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => window.__auditAttractVideo.paused), true, 'A hidden page stops its media')
    await advance(ATTRACT_IDLE_MS * 2)
    await absent(page)
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await advance(ATTRACT_IDLE_MS - 1)
    await absent(page)
    assert.ok(await page.locator('audio').evaluate((a) => a.paused), 'Tab return alone must not wake idle music')
    await advance(1)
    await overlay(page).waitFor()
  })

  for (const viewport of [{ width: 1080, height: 1920 }, { width: 390, height: 844 }]) {
    await scenario(`touch wake and layout ${viewport.width}x${viewport.height}`, { ...viewport, touch: true }, async ({ page, advance, record }) => {
      const button = await page.getByRole('button', { name: 'Mulai Foto', exact: true }).boundingBox()
      await advance(ATTRACT_IDLE_MS)
      await overlay(page).waitFor()
      await record('video-touch-layout')
      await page.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2)
      await overlay(page).waitFor({ state: 'detached' })
      await advance(500)
      await sleep(350)
      assert.equal(await page.locator('.character-screen').count(), 0)
      await page.getByRole('button', { name: 'Mulai Foto', exact: true }).tap()
      await page.locator('.character-screen').waitFor()
    })
  }

  for (const failure of [{ name: 'missing video', videoFailure: true }, { name: 'autoplay refusal', blockedPlay: true }]) {
    await scenario(`${failure.name} leaves a usable fallback`, failure, async ({ page, advance, record }) => {
      await advance(ATTRACT_IDLE_MS)
      await overlay(page).waitFor()
      await waitUntil(() => overlay(page).locator('video').count().then((count) => count === 0), `${failure.name} did not show a static fallback`)
      assert.ok((await overlay(page).textContent()).includes('Sentuh layar untuk mulai foto'))
      await checkAudio(page, advance, 0)
      await record(failure.videoFailure ? 'missing-video-fallback' : 'autoplay-blocked-fallback')
      await page.mouse.click(100, 100)
      await overlay(page).waitFor({ state: 'detached' })
      await page.locator('.home').waitFor()
      await checkAudio(page, advance, 0.2)
    })
  }

  console.log(JSON.stringify({ ok: true, results, screenshots, simulatedGenerations: calls.length, output }, null, 2))
} finally {
  releaseGeneration?.()
  await fs.writeFile(path.join(output, 'results.json'), JSON.stringify({ results, screenshots, simulatedGenerations: calls.length }, null, 2))
  await browser?.close()
  await new Promise((resolve) => server.close(resolve))
  await instance.close()
  await fs.rm(temporary, { recursive: true, force: true })
}
