import { fixtureBeams, fixtureChannelMap, fixtureMode } from '@shared/fixtureProfiles'
import type { EffectDef, FixtureDef, MovementPathDef } from '@shared/types'
import { FIXTURE_ATTRIBUTE_MAP, isDimmerAttribute, scaleAttribute } from './automationRuntime'
import { computePatternPatch } from './patternRuntime'
import { computeDrawableCurvePatch } from './curveEffects'
import { computeMovementPatch } from './movementRuntime'

/** Options for the effect patch: movement path lookup, the base look for Relative
 *  effects (Guide pp.164-166), and the activation seed for Random (Variable) orders.
 *  `baseValues` is the base look in attribute space (cue resolved + active
 *  presets + overrides, later wins): the colour source for a Dimmer effect
 *  on a virtual-dimmer fixture, where the effect scales the LED channels
 *  by the level and a channel patch has already scaled the base dimmer
 *  away. `activationSeeds` carries a PER-EFFECT seed (keyed by effect id);
 *  an effect uses its own entry, falling back to the single `activationSeed`
 *  (and then 0) — so activating one random-variable effect never reshuffles
 *  another already-running one. */
export interface EffectPatchOptions {
  movementPaths?: MovementPathDef[]
  base?: Record<number, number>
  activationSeed?: number
  activationSeeds?: Record<string, number>
  baseValues?: Record<string, Record<string, number>>
  timeSecondsById?: Record<string, number>
  activationElapsedSecondsById?: Record<string, number>
}

/** Per-effect activation seeds for Random (Variable) orders (Guide p.151:
 *  the random order changes each time the effect becomes active, and stays
 *  the same within one activation). Given the previous seed map and the
 *  effects now handed to the output loop, keep each still-enabled effect's
 *  seed and mint a fresh one for every effect that just became enabled
 *  (or appeared); disabled and absent effects drop out, so re-enabling one
 *  later is a new activation with a new order. Pure, so the rule is
 *  unit-testable without the output loop. */
export function assignActivationSeeds(
  previous: Map<string, number>,
  effects: EffectDef[],
  freshSeed: () => number = () => Math.floor(Math.random() * 0x7fffffff)
): Map<string, number> {
  const next = new Map<string, number>()
  for (const effect of effects) {
    if (!effect.enabled) continue
    const kept = previous.get(effect.id)
    next.set(effect.id, kept !== undefined ? kept : freshSeed())
  }
  return next
}

/** Keeps each enabled effect's activation time until it is disabled or
 *  removed, so one-time effect envelopes do not restart on reconfiguration. */
export function assignActivationTimes(
  previous: Map<string, number>,
  effects: EffectDef[],
  now: number
): Map<string, number> {
  const next = new Map<string, number>()
  for (const effect of effects) {
    if (effect.enabled) next.set(effect.id, previous.get(effect.id) ?? now)
  }
  return next
}

/** Per-pixel time-offset stagger, in units of one pixel step (Guide p.152):
 *  with Consider Spacing on, the stagger follows the spacing-based
 *  `position` (projected Preview distance) instead of the uniform phase
 *  index — the first pixel has zero delay and the last the full
 *  (count-1) × timeOffset stagger, with intermediate pixels by distance.
 *  With spacing off it is exactly the phase index, so grouping/repeat
 *  behaviour is unchanged. */
export function pixelTimeStagger(pixel: EffectPixel, count: number, considerSpacing: boolean): number {
  return considerSpacing ? pixel.position * (count - 1) : pixel.phaseIndex
}

/**
 * Write a Dimmer value for a fixture with no dimmer channel (LightKey
 * virtual dimmer, Piece 12): the level scales the fixture's LED channels,
 * driven by the colour from the base look's attribute values (or the
 * fixture defaults when the base look carries no colour for it — a fresh
 * fixture still chases in its default blue). A fixture with a physical
 * dimmer channel never reaches this: its channel is written directly and
 * the hardware dims. Blend mode and master scaling are honoured.
 */
export function writeVirtualDimmer(
  into: Record<number, number>,
  fixture: FixtureDef,
  level255: number,
  effect: EffectDef,
  master: number,
  baseValues?: Record<string, Record<string, number>>
): void {
  const map = fixtureChannelMap(fixture)
  if (map['intensity'] !== undefined) return
  const values = baseValues?.[fixture.id] ?? {}
  const level = Math.max(0, Math.min(255, level255))
  for (const [attr, offset] of Object.entries(map)) {
    if (!isDimmerAttribute(attr)) continue
    const channel = fixture.channelStart + offset
    const colour =
      typeof values[attr] === 'number'
        ? values[attr]
        : fixture.defaultValues?.[attr] ??
          fixtureMode(fixture)?.channels.find((c) => c.attribute === attr)?.defaultValue ??
          0
    const next = scaleAttribute(attr, (Math.max(0, Math.min(255, colour)) * level) / 255, fixture.ignoreMasterDimmer ? 255 : master)
    writeEffectChannel(into, channel, next, effect.blendMode)
  }
}

/** Effect speed in cycles per second, honouring BPM sync.
 *  Guide ch.10, p.150: fixed duration (cycles = 1 / duration) or beat-controlled timing
 *  (beat multiplier = beats per cycle, so ÷2 repeats twice per beat). Legacy effects
 *  without timing fields keep the old speed/syncToBpm behaviour exactly. */
export function effectFrequency(effect: EffectDef, bpm: number): number {
  if (effect.timingMode === 'fixed' && effect.durationMs && effect.durationMs > 0) {
    return 1000 / effect.durationMs
  }
  if (effect.timingMode === 'beat' && effect.beatMultiplier && effect.beatMultiplier > 0) {
    return (Math.max(1, bpm) / 60) / effect.beatMultiplier
  }
  const speed = Number.isFinite(effect.speed) ? Math.max(0, effect.speed) : 1
  return effect.syncToBpm ? (Math.max(1, bpm) / 60) * speed : speed
}

/** Full cycle duration in seconds, or undefined for random timing (Guide p.150:
 *  random pattern effects have no fixed cycle). */
export function effectDurationSeconds(effect: EffectDef, bpm: number): number | undefined {
  if (effect.timingMode === 'fixed' && effect.durationMs && effect.durationMs > 0) {
    return effect.durationMs / 1000
  }
  if (effect.timingMode === 'beat' && effect.beatMultiplier && effect.beatMultiplier > 0) {
    return (effect.beatMultiplier * 60) / Math.max(1, bpm)
  }
  if (effect.timingMode === 'random') return undefined
  const frequency = effectFrequency(effect, bpm)
  return frequency > 0 ? 1 / frequency : undefined
}

/** Normalised oscillator output in the range -1..1. */
export function waveformValue(wave: EffectDef['waveform'], phase: number, seed = 0): number {
  const t = phase - Math.floor(phase)
  switch (wave) {
    case 'sine':
      return Math.sin(t * Math.PI * 2)
    case 'cosine':
      return Math.cos(t * Math.PI * 2)
    case 'triangle':
      return 1 - 4 * Math.abs(t - 0.5)
    case 'square':
      return t < 0.5 ? 1 : -1
    case 'saw':
      return 2 * t - 1
    case 'pulse':
      return t < 0.2 ? 1 : -1
    case 'smooth':
      return (t * t * (3 - 2 * t)) * 2 - 1
    case 'random': {
      // Stable per cycle and per fixture, so it steps instead of shimmering
      // at frame rate.
      const n = Math.sin(Math.floor(phase) * 127.1 + seed * 311.7) * 43758.5453
      return (n - Math.floor(n)) * 2 - 1
    }
    default:
      return 0
  }
}

/** Preview position of a fixture (first instance), for position-based orders. */
function fixturePreviewPosition(fixture: FixtureDef): { x: number; y: number } {
  return fixture.previewPositions?.[0] ?? fixture.previewPosition ?? { x: 0, y: 0 }
}

function shortNameOf(fixture: FixtureDef): string {
  return fixture.shortName ?? fixture.name
}

function addressOf(fixture: FixtureDef): number {
  return (fixture.universe ?? 1) * 512 + fixture.channelStart
}

/** Deterministic shuffle (mulberry32 PRNG + Fisher-Yates): the same seed
 *  always yields the same order, different seeds yield genuinely different
 *  orders. A string hash cannot do this job — hashing the seed BEFORE the
 *  fixture id (`${effect.id}:${seed}:${id}`) makes the seed a common prefix
 *  that cancels out of the comparison, so for ids sharing a prefix (Jake's
 *  demo fixtures: 'simger-q12bt-1'…'simger-q12bt-4') only 2 distinct orders
 *  appear over 500 seeds. The shuffle gives 495. */
export function seededShuffle<T>(items: T[], seed: number): T[] {
  const out = [...items]
  let s = seed | 0
  const next = (): number => {
    s = (s + 0x6d2b79f5) | 0
    let t = Math.imul(s ^ (s >>> 15), s | 1)
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    const tmp = out[i]
    out[i] = out[j]
    out[j] = tmp
  }
  return out
}
/** Guide ch.10, pp.151-152: the order pixels are passed through. 'forward' is patch
 *  order; 'random' is the legacy stable hash (Random (Fixed)); 'random-variable'
 *  re-rolls per activation seed. Position-based orders use Preview positions;
 *  short-name and address orders use the fixture's short name / DMX address. */
export function orderedEffectFixtures(
  effect: EffectDef,
  fixtures: FixtureDef[],
  activationSeed = 0
): FixtureDef[] {
  const order = effect.fixtureOrder ?? 'forward'
  const by = (key: (f: FixtureDef) => number, descending = false) =>
    [...fixtures].sort((a, b) => (descending ? key(b) - key(a) : key(a) - key(b)))
  switch (order) {
    case 'reverse':
      return [...fixtures].reverse()
    case 'left-right':
      return by((f) => fixturePreviewPosition(f).x)
    case 'right-left':
      return by((f) => fixturePreviewPosition(f).x, true)
    case 'top-bottom':
      return by((f) => fixturePreviewPosition(f).y)
    case 'bottom-top':
      return by((f) => fixturePreviewPosition(f).y, true)
    case 'short-name-asc':
      return [...fixtures].sort((a, b) => shortNameOf(a).localeCompare(shortNameOf(b)))
    case 'short-name-desc':
      return [...fixtures].sort((a, b) => shortNameOf(b).localeCompare(shortNameOf(a)))
    case 'address-asc':
      return by(addressOf)
    case 'address-desc':
      return by(addressOf, true)
    case 'custom-direction': {
      // Pixels are passed through along the custom direction as they appear in the
      // Preview: score is the projection onto the direction (0° = left to right,
      // 90° = top to bottom in screen coordinates).
      const angle = ((effect.customDirectionAngle ?? 0) * Math.PI) / 180
      const dx = Math.cos(angle)
      const dy = Math.sin(angle)
      return by((f) => {
        const p = fixturePreviewPosition(f)
        return p.x * dx + p.y * dy
      })
    }
    case 'custom': {
      // Guide pp.152-153: the stored numbers are the order — lowest first.
      // Fixtures without a number trail the numbered ones, in patch order.
      const numbers = effect.customFixtureNumbers ?? {}
      const rank = new Map(fixtures.map((f, i) => [f.id, i]))
      return [...fixtures].sort((a, b) => {
        const na = numbers[a.id] ?? Infinity
        const nb = numbers[b.id] ?? Infinity
        return na - nb || (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0)
      })
    }
    case 'random-variable': {
      // Re-rolls per activation seed (stable within one activation).
      return seededShuffle(fixtures, activationSeed)
    }
    case 'random':
    case 'random-fixed': {
      // Guide p.151: the random order changes each time you select this
      // option but stays the same afterwards. A stored seed shuffles with
      // it; effects saved before the seed existed keep the legacy id-only
      // hash, so their order never changes on upgrade.
      if (effect.randomOrderSeed !== undefined) return seededShuffle(fixtures, effect.randomOrderSeed)
      const hash = (id: string) =>
        [...`${effect.id}:${id}`].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) | 0, 7)
      return [...fixtures].sort((a, b) => hash(a.id) - hash(b.id))
    }
    default:
      return fixtures
  }
}

/** One pixel of an effect: a fixture (or one of its beams) with its position along the
 *  effect order (0..1) and its phase index (which step of the pattern/curve it is on).
 *  Guide p.151: a pixel is the smallest unit which can be individually controlled —
 *  either a fixture or a group of beams which can be individually controlled. */
export interface EffectPixel {
  fixture: FixtureDef
  /** Channel attribute this pixel writes (beam-resolved, e.g. 'red 2'). */
  attribute: string
  /** Beam id when this pixel is one beam of a multi-beam fixture (for resolving
   *  sibling color channels of the same beam). */
  beamId?: string
  /** 0..1 position along the order (by index, or by projected Preview distance when
   *  Consider Spacing is on). */
  position: number
  /** Phase index after origin / grouping / repeat are applied. */
  phaseIndex: number
}

/** Effective custom-order number per fixture id, for a custom order (Guide
 *  pp.152-153): the stored number where one exists; a fixture without one
 *  continues past the largest stored number (in order), so it trails the
 *  numbered fixtures as its own step; with no numbers at all the fixtures
 *  are numbered 1..n in order. `min`/`max` are over the effective numbers. */
function customOrderNumbers(
  effect: EffectDef,
  ordered: FixtureDef[]
): { numbers: Map<string, number>; min: number; max: number } {
  const stored = effect.customFixtureNumbers ?? {}
  let maxStored = 0
  for (const fixture of ordered) {
    const n = stored[fixture.id]
    if (n !== undefined && n > maxStored) maxStored = n
  }
  const numbers = new Map<string, number>()
  let next = maxStored + 1
  for (const fixture of ordered) {
    const n = stored[fixture.id]
    numbers.set(fixture.id, n !== undefined ? n : next++)
  }
  const values = [...numbers.values()]
  return { numbers, min: values.length ? Math.min(...values) : 0, max: values.length ? Math.max(...values) : 0 }
}

/**
 * Order the pixels of an effect (Guide pp.151-152). `attribute` is the channel attribute
 * each pixel writes; when pixelMode is 'fixtures' every fixture is one pixel (all its
 * beams share one value), otherwise each individually controllable beam group is a pixel.
 * Origin, grouping and repeat are applied to the ordered pixels.
 */
export function orderedEffectPixels(
  effect: EffectDef,
  fixtures: FixtureDef[],
  attribute: string,
  activationSeed = 0
): EffectPixel[] {
  const ordered = orderedEffectFixtures(effect, fixtures, activationSeed)
  // Guide pp.152-153: a custom order applies to whole fixtures only — the
  // beams of a fixture are never split into separate pixels under it.
  const pixelMode = effect.fixtureOrder === 'custom' ? 'fixtures' : (effect.pixelMode ?? 'beams')
  // The custom numbers each fixture runs on, for a custom order: the stored
  // number where one exists, otherwise sequential numbers continuing past
  // the largest stored one (in order), so an unnumbered fixture trails the
  // numbered ones as its own step; with no numbers at all the fixtures are
  // numbered 1..n in order.
  const customNumbers = effect.fixtureOrder === 'custom' && ordered.length > 0
    ? customOrderNumbers(effect, ordered)
    : null
  // Build one entry per pixel, in order.
  type RawPixel = { fixture: FixtureDef; attribute: string; beamId?: string }
  const raw: RawPixel[] = []
  for (const fixture of ordered) {
    if (pixelMode === 'fixtures') {
      raw.push({ fixture, attribute })
      continue
    }
    const beams = fixtureBeams(fixture).filter((beam) => beam.properties[attribute] !== undefined)
    if (beams.length > 0) {
      for (const beam of beams) raw.push({ fixture, attribute: beam.properties[attribute], beamId: beam.id })
    } else {
      raw.push({ fixture, attribute })
    }
  }
  // Origin: From Center passes through pixels from the center to the edges,
  // To Center from the edges to the center. Neither applies to random or custom orders.
  const origin = effect.fixtureOrderOrigin ?? 'start-end'
  const orderIsRandomOrCustom = ['random', 'random-fixed', 'random-variable', 'custom'].includes(
    effect.fixtureOrder ?? 'forward'
  )
  let indices = raw.map((_, i) => i)
  if (origin !== 'start-end' && !orderIsRandomOrCustom && raw.length > 1) {
    const mid = (raw.length - 1) / 2
    const fromCenter = [...indices].sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))
    indices = origin === 'from-center' ? fromCenter : [...fromCenter].reverse()
  }
  const count = raw.length
  const pixels: EffectPixel[] = indices.map((rawIndex, position) => {
    // Position along the order: by index, or by projected Preview distance when
    // Consider Spacing is on (curve and movement effects). A custom order is
    // different: the numbers define both the step (phaseIndex) and the
    // normalised position, so a shared number is one pixel and a skipped
    // number is a gap in every runtime (curve, movement, pattern, legacy
    // oscillator) the same way. The first number is always step 0 — the
    // numbers are relative, not absolute. Consider Spacing does not apply
    // under a custom order: the numbers ARE the spacing.
    let normalized = count <= 1 ? 0 : position / (count - 1)
    let phaseIndex = position
    if (customNumbers) {
      const n = customNumbers.numbers.get(raw[rawIndex].fixture.id) ?? customNumbers.min
      phaseIndex = n - customNumbers.min
      normalized = customNumbers.max > customNumbers.min ? (n - customNumbers.min) / (customNumbers.max - customNumbers.min) : 0
    } else if (effect.considerSpacing && count > 1) {
      const positions = raw.map((p) => fixturePreviewPosition(p.fixture))
      const first = positions[indices[0]]
      const last = positions[indices[count - 1]]
      const total = Math.hypot(last.x - first.x, last.y - first.y)
      const current = positions[rawIndex]
      normalized =
        total > 0 ? Math.hypot(current.x - first.x, current.y - first.y) / total : normalized
    }
    return { fixture: raw[rawIndex].fixture, attribute: raw[rawIndex].attribute, beamId: raw[rawIndex].beamId, position: normalized, phaseIndex }
  })
  // Grouping: N adjacent pixels act like a single pixel.
  const grouping = Math.max(1, Math.floor(effect.fixtureGrouping ?? 1))
  if (grouping > 1) {
    for (const pixel of pixels) pixel.phaseIndex = Math.floor(pixel.phaseIndex / grouping)
  }
  // Repeat: repeat the effect after every Nth pixel.
  const repeat = Math.max(0, Math.floor(effect.fixtureRepeat ?? 0))
  if (repeat > 1) {
    for (const pixel of pixels) pixel.phaseIndex = pixel.phaseIndex % repeat
  }
  return pixels
}

/** Overlay blend (Guide ch.10, p.173): overlaid effects add their values; colors use the
 *  'screen' blend mode. */
export function blendEffectValue(
  blendMode: EffectDef['blendMode'],
  existing: number | undefined,
  next: number
): number {
  if (blendMode === 'add') return Math.min(255, (existing ?? 0) + next)
  if (blendMode === 'max') return Math.max(existing ?? 0, next)
  if (blendMode === 'screen') {
    const a = existing ?? 0
    return Math.round(255 - ((255 - a) * (255 - next)) / 255)
  }
  return next
}

/** Write one effect channel value, honouring the effect's blend mode. */
export function writeEffectChannel(
  channels: Record<number, number>,
  channel: number,
  value: number,
  blendMode: EffectDef['blendMode']
): void {
  channels[channel] = blendEffectValue(blendMode, channels[channel], Math.round(value))
}

/** Colour attributes (plus their numbered cell variants, red2 …) — a
 *  colour write to one of these is light, so it also opens the dimmer
 *  (see writeColourDimmer). */
export const COLOUR_ATTRIBUTE = /^(red|green|blue|cyan|magenta|yellow|white|amber|uv|lime)\d*$/

/**
 * Open a fixture's physical dimmer for a colour effect (Jake,
 * 27 Nov 2026 — PB1): a colour effect writes colour channels only,
 * so a fixture with a real dimmer channel stays dark — the dimmer
 * gates the colour both on DMX (intensity 0 = no light, whatever the
 * RGB) and in the Preview (the cell colours are multiplied by the
 * dimmer) — while a fixture with no dimmer channel (virtual dimmer:
 * Q12BT and the like) lights from the colour alone. A colour effect
 * must therefore light every fixture it writes to, as it does a
 * single-light fixture. The dimmer opens to full (master-scaled)
 * whenever the effect writes a non-black colour to the fixture, so
 * the effect's colour shows exactly as on a virtual-dimmer fixture;
 * when the effect writes black the intensity channel is left alone,
 * so the base look's dimmer stands and is never closed by the effect.
 * Guide ch.10 p.148 says the dimmers should be open so the effect
 * can be seen — this is the app opening them for the effect, the
 * state LightKey's own guidance assumes. A fixture with no intensity
 * channel is untouched (its colour channels are already its output).
 */
export function writeColourDimmer(
  into: Record<number, number>,
  fixture: FixtureDef,
  peakColour255: number,
  effect: EffectDef,
  master: number
): void {
  if (peakColour255 <= 0) return
  const map = fixtureChannelMap(fixture)
  const offset = map['intensity']
  if (offset === undefined) return
  const next = scaleAttribute('intensity', 255, fixture.ignoreMasterDimmer ? 255 : master)
  writeEffectChannel(into, fixture.channelStart + offset, next, effect.blendMode)
}

/**
 * Per-channel values produced by all enabled effects at a moment in time.
 * Effects override the base look on the channels they target; later effects
 * win when two target the same channel.
 * Guide ch.10: pattern, curve and movement effects are evaluated by their own
 * runtimes; the legacy waveform oscillator path below is unchanged.
 */
export function computeEffectPatch(
  fixtures: FixtureDef[],
  effects: EffectDef[],
  defaultTimeSeconds: number,
  bpm: number,
  master = 255,
  options: EffectPatchOptions = {}
): Record<number, number> {
  const channels: Record<number, number> = {}
  const enabled = effects.filter((effect) => effect.enabled)
  if (enabled.length === 0) return channels

  for (const effect of enabled) {
    const timeSeconds = options.timeSecondsById?.[effect.id] ?? defaultTimeSeconds
    const ids = new Set(effect.fixtureIds)
    // An effect with no fixtures runs on nothing (Jake, 27 Nov 2026):
    // an empty fixtureIds used to mean "all fixtures" and is expanded
    // to every fixture on load (migrateShow), so a stored effect never
    // carries an empty list unless the editor emptied it on purpose.
    const targets = fixtures.filter((f) => ids.has(f.id))
    if (targets.length === 0) continue
    // Per-effect activation seed (Guide p.151): a random-variable effect
    // re-rolls on ITS OWN activation only — a shared seed would reshuffle
    // every other random-variable effect running alongside it.
    const effectSeed = options.activationSeeds?.[effect.id] ?? options.activationSeed ?? 0
    const effectOptions: EffectPatchOptions = { ...options, activationSeed: effectSeed }
    const kind = effect.kind ?? 'curve'
    if (kind === 'pattern' && effect.pattern) {
      const activationElapsedSeconds = options.timeSecondsById?.[effect.id]
        ?? options.activationElapsedSecondsById?.[effect.id]
        ?? timeSeconds
      computePatternPatch(
        targets,
        effect,
        timeSeconds,
        bpm,
        master,
        effectSeed,
        channels,
        options.baseValues,
        activationElapsedSeconds
      )
      continue
    }
    if (kind === 'movement' && effect.movementPathId) {
      computeMovementPatch(targets, effect, timeSeconds, bpm, master, effectOptions, channels)
      continue
    }
    if (kind === 'curve' && effect.curveComponents && effect.curveComponents.length > 0) {
      computeDrawableCurvePatch(targets, effect, timeSeconds, bpm, master, effectOptions, channels)
      continue
    }
    // Legacy waveform oscillator path (unchanged behaviour): when the effect's
    // attribute is a beam property, each beam becomes its own phase target.
    // With no phase spread every cell gets the same value (unison); with a
    // spread the wave chases across the cells. Any other attribute (a global
    // dimmer, pan, strobe) stays one target for the whole fixture.
    const pixels = orderedEffectPixels(effect, targets, effect.attribute, effectSeed)
    if (pixels.length === 0) continue
    const frequency = effectFrequency(effect, bpm)
    const spread = Math.max(0, effect.phaseSpread) / 360
    const size = Math.max(0, Math.min(255, effect.size))
    const offset = Math.max(0, Math.min(255, effect.offset))
    // Colour effects also open the dimmer (writeColourDimmer): the peak
    // colour written to each fixture, so a fixture with a physical
    // dimmer lights exactly when the effect lights it.
    const colourPeaks = COLOUR_ATTRIBUTE.test(effect.attribute) ? new Map<string, number>() : null

    pixels.forEach((pixel, index) => {
      const { fixture, attribute } = pixel
      if (fixture.disabled) return
      const map = fixtureChannelMap(fixture)
      const channelOffset = map[attribute]

      // Guide p.154: the spread is subtracted — a later pixel runs behind the
      // preceding one, so the wave chases across the cells in fixture order.
      const phase =
        timeSeconds * frequency -
        (pixels.length > 1 ? spread * pixel.position : 0)
      const wave = waveformValue(effect.waveform, phase, index)
      const value = effect.minValue !== undefined || effect.maxValue !== undefined
        ? Math.max(0, Math.min(255, effect.minValue ?? 0)) + ((wave + 1) / 2) * (Math.max(0, Math.min(255, effect.maxValue ?? 255)) - Math.max(0, Math.min(255, effect.minValue ?? 0)))
        : offset + wave * size
      if (colourPeaks) colourPeaks.set(fixture.id, Math.max(colourPeaks.get(fixture.id) ?? 0, value))
      // No dimmer channel (LightKey virtual dimmer, Piece 12): the level
      // scales the fixture's LED channels instead.
      if (channelOffset === undefined) {
        if (attribute === 'intensity') writeVirtualDimmer(channels, fixture, value, effect, master, options.baseValues)
        return
      }
      const channel = fixture.channelStart + channelOffset
      // Ignore Master Dimmer (LightKey Fixture Options, Guide p.62): the
      // master fader never scales this fixture — effects included.
      const next = scaleAttribute(
        attribute,
        value,
        fixture.ignoreMasterDimmer ? 255 : master
      )
      writeEffectChannel(channels, channel, next, effect.blendMode)
    })
    if (colourPeaks) for (const fixture of targets) writeColourDimmer(channels, fixture, colourPeaks.get(fixture.id) ?? 0, effect, master)
  }

  return channels
}

/** Layer an effect patch over a base look. */
export function mergeEffects(
  base: Record<number, number>,
  effectPatch: Record<number, number>
): Record<number, number> {
  return { ...base, ...effectPatch }
}
