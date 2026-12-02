/** BPM detection (Jake, 2 Dec 2026): estimate a song's tempo from its
 *  decoded audio, so the BPM field can fill itself in instead of
 *  being typed. Pure helpers (testable without a browser) — they take
 *  mono samples and a sample rate, never an AudioContext.
 *
 *  Method: spectral-flux onset envelope (short-time Fourier transform,
 *  sum of positive magnitude changes) → autocorrelation over the
 *  30–300 BPM lag range → parabolic interpolation for sub-frame
 *  precision → a mild log-tempo prior centred on 120 BPM, which
 *  breaks the near-ties between a tempo and its octave (the classic
 *  failure is reading 56 or 226 for a 113 song; the ×½ / ×2 buttons
 *  in the strip are the escape hatch for the rest). Runs once per
 *  song add / Detect press, never per frame.
 *
 *  Confidence is the winning autocorrelation peak as a fraction of
 *  the envelope's total energy: a strongly periodic onset train
 *  scores high, white noise or silence scores near zero. Below the
 *  threshold the detector reports failure (null) instead of guessing
 *  — the strip leaves the BPM field alone then. */
export const BPM_DETECT_MIN = 30
export const BPM_DETECT_MAX = 300
export const BPM_DETECT_CONFIDENCE_MIN = 0.25
/** The analysis window: the first two minutes are plenty for a
 *  tempo, and capping it bounds the one-off cost on long songs. */
export const BPM_DETECT_MAX_SECONDS = 120

/** Halve a BPM (correct an octave-high detection), clamped to the
 *  BPM field's range. */
export function halveBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) return 120
  return Math.max(BPM_DETECT_MIN, Math.min(BPM_DETECT_MAX, Math.round(bpm / 2)))
}

/** Double a BPM (correct an octave-low detection), clamped to the
 *  BPM field's range. */
export function doubleBpm(bpm: number): number {
  if (!Number.isFinite(bpm)) return 120
  return Math.max(BPM_DETECT_MIN, Math.min(BPM_DETECT_MAX, Math.round(bpm * 2)))
}

/** Iterative radix-2 FFT (real input, separate real/imag arrays).
 *  In-house so the detector has no dependency to install — the
 *  snapshot push cannot carry a package.json change (the remote
 *  keeps its own allowScripts block), and the detector must run in
 *  unit tests with no AudioContext. */
function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length
  // Bit-reversal permutation.
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr
      const ti = im[i]; im[i] = im[j]; im[j] = ti
    }
  }
  // Butterfly passes.
  for (let len = 2; len <= n; len <<= 1) {
    const angle = -2 * Math.PI / len
    const wr = Math.cos(angle)
    const wi = Math.sin(angle)
    const half = len >> 1
    for (let i = 0; i < n; i += len) {
      let cwr = 1
      let cwi = 0
      for (let k = 0; k < half; k++) {
        const ur = re[i + k]
        const ui = im[i + k]
        const vr = re[i + k + half] * cwr - im[i + k + half] * cwi
        const vi = re[i + k + half] * cwi + im[i + k + half] * cwr
        re[i + k] = ur + vr
        im[i + k] = ui + vi
        re[i + k + half] = ur - vr
        im[i + k + half] = ui - vi
        const nwr = cwr * wr - cwi * wi
        cwi = cwr * wi + cwi * wr
        cwr = nwr
      }
    }
  }
}

/** Downsample by block averaging (a crude low-pass, good enough for
 *  onset work) to the target rate. Returns the new samples. */
function downsample(samples: ArrayLike<number>, sampleRate: number, targetRate: number): Float32Array {
  const factor = Math.max(1, Math.round(sampleRate / targetRate))
  if (factor <= 1) return Float32Array.from(samples as ArrayLike<number>)
  const outLen = Math.floor(samples.length / factor)
  const out = new Float32Array(outLen)
  for (let i = 0; i < outLen; i++) {
    let sum = 0
    const start = i * factor
    for (let k = 0; k < factor; k++) sum += samples[start + k] ?? 0
    out[i] = sum / factor
  }
  return out
}

/** Spectral-flux onset envelope: one value per hop — how much the
 *  spectrum grew since the previous frame. Drum hits and note
 *  attacks read as sharp peaks; a steady pad reads near zero. */
export function onsetEnvelope(samples: ArrayLike<number>, sampleRate: number): { envelope: Float32Array; rateHz: number } {
  const targetRate = 11025
  const frameSize = 512
  const hop = 256
  const down = downsample(samples, sampleRate, targetRate)
  const maxSamples = BPM_DETECT_MAX_SECONDS * targetRate
  const usable = down.subarray(0, Math.min(down.length, maxSamples))
  const frameCount = Math.max(0, Math.floor((usable.length - frameSize) / hop) + 1)
  const envelope = new Float32Array(Math.max(0, frameCount))
  if (frameCount <= 0) return { envelope, rateHz: targetRate / hop }
  // Hann window.
  const window = new Float64Array(frameSize)
  for (let i = 0; i < frameSize; i++) window[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (frameSize - 1)))
  const re = new Float64Array(frameSize)
  const im = new Float64Array(frameSize)
  const prevMag = new Float64Array(frameSize / 2)
  for (let f = 0; f < frameCount; f++) {
    const start = f * hop
    for (let i = 0; i < frameSize; i++) {
      re[i] = (usable[start + i] ?? 0) * window[i]
      im[i] = 0
    }
    fft(re, im)
    let flux = 0
    // Skip the DC bin (bin 0) and the very bottom (bin 1, ~20 Hz):
    // rumble and DC drift are not onsets.
    for (let k = 2; k < frameSize / 2; k++) {
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k])
      const diff = mag - prevMag[k]
      if (diff > 0) flux += diff
      prevMag[k] = mag
    }
    envelope[f] = flux
  }
  // Smooth the envelope (two passes of a [1,2,1]/4 binomial blur):
  // onsets are quantised to frame boundaries, so a beat period of
  // 18.46 frames reads as alternating 18/19-frame gaps — and the
  // 2-beat lag (18+19) then aligns better than the 1-beat lag, which
  // is how a 140 BPM track reads as 70. Widening each pulse to ~5
  // frames makes a 1-frame misalignment still overlap, so the true
  // period competes fairly with its multiples and the tempo prior
  // breaks the tie. It broadens the autocorrelation peak but does
  // not shift it, so the interpolated tempo stays precise.
  for (let pass = 0; pass < 2; pass++) {
    let prev = envelope[0]
    for (let i = 0; i < frameCount; i++) {
      const cur = envelope[i]
      const next = envelope[i + 1] ?? cur
      envelope[i] = (prev + 2 * cur + next) / 4
      prev = cur
    }
  }
  return { envelope, rateHz: targetRate / hop }
}

export interface DetectedBpm {
  bpm: number
  /** 0–1: the winning autocorrelation peak as a fraction of the
   *  envelope's total energy. High for a clear beat, near zero for
   *  noise or silence. */
  confidence: number
}

/** Estimate the tempo of mono samples. Returns null when there is
 *  not enough audio, no onsets at all, or the beat is too weak to
 *  trust — the caller leaves the BPM field alone then. */
export function detectBpm(samples: ArrayLike<number>, sampleRate: number): DetectedBpm | null {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0 || samples.length < sampleRate * 4) return null
  const { envelope, rateHz } = onsetEnvelope(samples, sampleRate)
  const n = envelope.length
  if (n < rateHz * 4) return null
  // Mean-removed envelope; R(0) is its total energy.
  let mean = 0
  for (let i = 0; i < n; i++) mean += envelope[i]
  mean /= n
  let r0 = 0
  const d = new Float64Array(n)
  for (let i = 0; i < n; i++) { d[i] = envelope[i] - mean; r0 += d[i] * d[i] }
  if (!(r0 > 1e-12)) return null
  const lagMin = Math.max(1, Math.ceil((rateHz * 60) / BPM_DETECT_MAX))
  const lagMax = Math.floor((rateHz * 60) / BPM_DETECT_MIN)
  if (lagMax <= lagMin) return null
  // Autocorrelation over the tempo lag range, weighted by a mild
  // log-tempo prior centred on 120 BPM (sigma one octave): it only
  // breaks near-ties, so a true 60 or 200 BPM song still wins its
  // own peak, while an 8th-note train reads as the quarter tempo
  // instead of double.
  const weighted = new Float64Array(lagMax + 2)
  const raw = new Float64Array(lagMax + 2)
  let bestLag = -1
  let bestScore = -Infinity
  for (let lag = lagMin; lag <= lagMax; lag++) {
    let sum = 0
    for (let t = 0; t < n - lag; t++) sum += d[t] * d[t + lag]
    const bpmAtLag = (60 * rateHz) / lag
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpmAtLag / 120), 2))
    raw[lag] = sum
    weighted[lag] = sum * prior
    if (weighted[lag] > bestScore) { bestScore = weighted[lag]; bestLag = lag }
  }
  if (bestLag < 0 || !(bestScore > 0)) return null
  // Parabolic interpolation around the winning lag for sub-frame
  // precision — the peak's true position between integer lags.
  let peakLag = bestLag
  if (bestLag > lagMin && bestLag < lagMax) {
    const a = weighted[bestLag - 1]
    const b = weighted[bestLag]
    const c = weighted[bestLag + 1]
    const denom = a - 2 * b + c
    if (denom !== 0) {
      const offset = 0.5 * (a - c) / denom
      if (Number.isFinite(offset) && Math.abs(offset) <= 1) peakLag = bestLag + offset
    }
  }
  const bpm = Math.max(BPM_DETECT_MIN, Math.min(BPM_DETECT_MAX, Math.round((60 * rateHz) / peakLag)))
  // Confidence from the RAW (unweighted) peak: how periodic the
  // onset train really is, regardless of the prior.
  const confidence = Math.max(0, Math.min(1, raw[bestLag] / r0))
  if (confidence < BPM_DETECT_CONFIDENCE_MIN) return null
  return { bpm, confidence }
}
