// BPM detection (Jake, 2 Dec 2026): the Detect button estimates a
// song's tempo from its decoded audio. These tests run the detector
// on synthetic signals with known tempos — click tracks at 90, 113
// and 140 BPM, an 8th-note octave case, and the failure cases
// (silence, white noise, too-short input) — without a browser.
import { describe, expect, it } from 'vitest'
import { detectBpm, doubleBpm, halveBpm, BPM_DETECT_CONFIDENCE_MIN } from '../src/shared/bpmDetect'

const RATE = 22050

/** A click track: short decaying bursts on the beat, like a metronome
 *  over a faint bed. `subAmp` adds quieter clicks on the off-beats
 *  (8th-note subdivisions) — the classic octave trap. */
function clickTrack(bpm: number, seconds: number, subAmp = 0): Float32Array {
  const n = Math.floor(RATE * seconds)
  const out = new Float32Array(n)
  const beat = 60 / bpm
  const click = (t0: number, amp: number) => {
    const len = Math.floor(0.02 * RATE)
    for (let i = 0; i < len; i++) {
      const t = i / RATE
      const idx = Math.floor(t0 * RATE) + i
      if (idx < n) out[idx] += amp * Math.exp(-t * 400) * Math.sin(2 * Math.PI * 1000 * t)
    }
  }
  for (let t = 0; t < seconds; t += beat) {
    click(t, 0.9)
    if (subAmp > 0) click(t + beat / 2, subAmp)
  }
  // A faint bed, so the track is not pure clicks.
  for (let i = 0; i < n; i++) out[i] += 0.03 * Math.sin(2 * Math.PI * 220 * (i / RATE))
  return out
}

/** Deterministic white noise (seeded, so the test is stable). */
function whiteNoise(seconds: number): Float32Array {
  const n = Math.floor(RATE * seconds)
  const out = new Float32Array(n)
  let seed = 12345
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    out[i] = (seed / 0x7fffffff) * 2 - 1
  }
  return out
}

describe('detectBpm', () => {
  it('finds 90 BPM on a click track', () => {
    const result = detectBpm(clickTrack(90, 20), RATE)
    expect(result).not.toBeNull()
    expect(result!.bpm).toBeGreaterThanOrEqual(89)
    expect(result!.bpm).toBeLessThanOrEqual(91)
    expect(result!.confidence).toBeGreaterThanOrEqual(BPM_DETECT_CONFIDENCE_MIN)
  })

  it('finds 113 BPM on a click track (the Christmas song tempo)', () => {
    const result = detectBpm(clickTrack(113, 20), RATE)
    expect(result).not.toBeNull()
    expect(result!.bpm).toBeGreaterThanOrEqual(112)
    expect(result!.bpm).toBeLessThanOrEqual(114)
    expect(result!.confidence).toBeGreaterThanOrEqual(BPM_DETECT_CONFIDENCE_MIN)
  })

  it('finds 140 BPM on a click track', () => {
    const result = detectBpm(clickTrack(140, 20), RATE)
    expect(result).not.toBeNull()
    expect(result!.bpm).toBeGreaterThanOrEqual(139)
    expect(result!.bpm).toBeLessThanOrEqual(141)
  })

  it('reads an 8th-note train as the quarter tempo or its octave — and the octave corrects in one tap', () => {
    const result = detectBpm(clickTrack(113, 20, 0.5), RATE)
    expect(result).not.toBeNull()
    // Either the quarter tempo (113) or its double (226) is an
    // acceptable read; the ×½ / ×2 buttons exist for the other one.
    expect([113, 226]).toContain(result!.bpm)
    if (result!.bpm === 226) expect(halveBpm(226)).toBe(113)
    if (result!.bpm === 113) expect(doubleBpm(113)).toBe(226)
  })

  it('returns null for silence (no onsets at all)', () => {
    expect(detectBpm(new Float32Array(RATE * 20), RATE)).toBeNull()
  })

  it('returns null for white noise (no periodic beat)', () => {
    expect(detectBpm(whiteNoise(20), RATE)).toBeNull()
  })

  it('returns null for input too short to hold a beat', () => {
    expect(detectBpm(clickTrack(120, 2), RATE)).toBeNull()
    expect(detectBpm(new Float32Array(0), RATE)).toBeNull()
    expect(detectBpm(clickTrack(120, 20), 0)).toBeNull()
  })
})

describe('halveBpm / doubleBpm', () => {
  it('halves and doubles, clamped to the BPM field range (30–300)', () => {
    expect(halveBpm(226)).toBe(113)
    expect(halveBpm(113)).toBe(57)
    expect(halveBpm(40)).toBe(30)
    expect(doubleBpm(113)).toBe(226)
    expect(doubleBpm(160)).toBe(300)
    expect(doubleBpm(200)).toBe(300)
    expect(halveBpm(NaN)).toBe(120)
    expect(doubleBpm(NaN)).toBe(120)
  })
})
