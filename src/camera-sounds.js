// Short, local cues. No downloads or microphone permission are needed.
function makeBuffer(context, seconds, sample) {
  const rate = context.sampleRate
  const buffer = context.createBuffer(1, Math.ceil(seconds * rate), rate)
  const samples = buffer.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = sample(i / rate)
  return buffer
}

function beep(context, frequency) {
  return makeBuffer(context, 0.12, (t) => {
    const envelope = Math.min(1, t / 0.006) * (1 - t / 0.12) ** 2
    return 0.14 * envelope * Math.sin(2 * Math.PI * frequency * t)
  })
}

function shutter(context) {
  // Mirror lift, shutter curtain and the softer spring return form one click.
  function impact(t, frequency) {
    if (t < 0) return 0
    const noise = (Math.random() * 2 - 1) * Math.exp(-t * 125)
    const phase = 2 * Math.PI * frequency * t
    const body = (Math.sin(phase) + 0.5 * Math.sin(phase * 2.7)) * Math.exp(-t * 76)
    return 0.22 * noise + 0.12 * body
  }
  return makeBuffer(context, 0.22, (t) =>
    impact(t, 285) + 0.65 * impact(t - 0.018, 820)
    + 0.9 * impact(t - 0.09, 215) + 0.38 * impact(t - 0.102, 540))
}

// Create the context inside the capture gesture. Play only the current tick
// so a cancelled countdown can never leave future sounds queued.
export function createCameraSounds() {
  let context
  let started = false
  function close() {
    if (context && context.state !== 'closed') context.close().catch(() => {})
  }
  function play(buffer, last = false) {
    // Do not accumulate delayed cues if the browser never grants playback.
    if (document.hidden || (started && context.state !== 'running')) return close()
    try {
      const source = context.createBufferSource()
      source.buffer = buffer
      source.connect(context.destination)
      if (last) source.onended = close
      source.start()
      started = true
    } catch { close() }
  }
  try {
    context = new AudioContext()
    if (context.state === 'suspended') context.resume().catch(close)
    const tick = beep(context, 740)
    const finalTick = beep(context, 988)
    const click = shutter(context)
    return {
      tick: (value) => play(value === 1 ? finalTick : tick),
      shutter: () => play(click, true),
      close,
    }
  } catch {
    close()
    return null // The visual countdown and capture also work without audio.
  }
}
