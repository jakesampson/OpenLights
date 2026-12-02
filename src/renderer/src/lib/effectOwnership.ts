import { fixtureChannelMap } from '@shared/fixtureProfiles'
import type { CueDef, EffectDef, FixtureDef } from '@shared/types'
import { isDimmerAttribute } from './automationRuntime'

/**
 * Which effects the output loop runs. An effect with no owner is global
 * (the palette switch); an owned effect runs only while its owner is
 * active — a preset while the preset is active, a sequence while the
 * sequence runs, a cue (a Live button id) while the button's level is
 * above zero.
 *
 * A Live button's effects (LiveControl.effectIds, Jake 26 Nov 2026 —
 * proven in LightKey by his own test: dragging a colour effect onto the
 * Live window creates a button that runs the effect) are passed in as
 * `liveEffects`, derived from the lit buttons by activeLiveEffectIds.
 * They run with `enabled` forced on: the button is the switch, so a
 * palette click in Design — which replaces the whole enabled set — must
 * not silently kill a lit Live button mid-show. The stored record keeps
 * whatever the palette left it at; only the runtime copy is forced.
 */
export function activeOwnedEffects(effects: EffectDef[], active: { presets: string[]; sequences: string[]; cues: Record<string, number>; liveEffects?: string[] }): EffectDef[] {
  return effects.flatMap((effect) => {
    if (active.liveEffects?.includes(effect.id)) return [{ ...effect, enabled: true }]
    if (!effect.owner) return [effect]
    if (effect.owner.type === 'preset') return active.presets.includes(effect.owner.id) ? [effect] : []
    if (effect.owner.type === 'sequence') return active.sequences.includes(effect.owner.id) ? [effect] : []
    return (active.cues[effect.owner.id] ?? 0) > 0 ? [effect] : []
  })
}

/**
 * The effects the output loop runs while an effect is open in the
 * editor (Jake, 2 Dec 2026 — the Design preview must show the effect
 * being built): the effect being edited runs with `enabled` forced on,
 * whatever its stored switch or owner says — like the chooser preview,
 * the edit is what the user is looking at. Closing the editor hands
 * the rig back to the stored state; the stored record is never touched
 * here. The forced copy replaces any runtime copy of the same id, so
 * the effect is never applied twice (an 'add' blend would double
 * otherwise). No editing effect returns the runtime set unchanged.
 */
export function withEditingEffectPreview(runtimeEffects: EffectDef[], editingEffect?: EffectDef): EffectDef[] {
  if (!editingEffect) return runtimeEffects
  return [...runtimeEffects.filter((e) => e.id !== editingEffect.id), { ...editingEffect, enabled: true }]
}

/** Colour attributes a colour effect writes (patternRuntime's
 *  writeColor): RGB, or CMY on a CMY fixture — never white / amber /
 *  UV / lime, so a static white in the same cue is not the effect's to
 *  own and stays. Beam variants (red2, "red 2") match by base name. */
const COLOUR_BASES = ['red', 'green', 'blue', 'cyan', 'magenta', 'yellow'] as const

const normAttr = (attr: string): string => attr.trim().toLowerCase().replace(/\s+/g, '')

/** Does this channel-map key name the base attribute, or one of its
 *  numbered beam variants (red, red2, "red 2")? */
function matchesBase(key: string, base: string): boolean {
  const n = normAttr(key)
  return n === base || (n.startsWith(base) && /^\d+$/.test(n.slice(base.length)))
}

/**
 * What an effect animates, as channel-map attribute names — or the
 * sentinels 'colour' (the RGB/CMY family) and 'dimmer' (the intensity
 * channel, or the LED channels on a virtual-dimmer fixture).
 *
 * Movement effects animate pan + tilt together (one path); curve
 * effects animate their components — hue / saturation / brightness
 * are the colour family, pan / tilt the position ones; pattern
 * effects animate their attribute ('color' = colour, 'intensity' =
 * dimmer); the legacy oscillator animates its single attribute.
 */
export function effectOwnedAttributes(effect: EffectDef): string[] {
  if (effect.kind === 'movement') return ['pan', 'tilt']
  if (effect.kind === 'curve' && effect.curveComponents?.length) {
    const attrs = new Set<string>()
    for (const component of effect.curveComponents) {
      const name = component.component.trim().toLowerCase()
      if (name === 'hue' || name === 'saturation' || name === 'brightness' || name === 'color') attrs.add('colour')
      else attrs.add(name)
    }
    return [...attrs]
  }
  const attribute = (effect.attribute ?? '').trim().toLowerCase()
  if (attribute === 'color') return ['colour']
  if (attribute === 'intensity') return ['dimmer']
  return attribute ? [attribute] : []
}

/**
 * The DMX channels an effect writes on these fixtures: the channels
 * its owned attributes resolve to in each fixture's channel map.
 * A dimmer effect on a virtual-dimmer fixture (no intensity channel)
 * writes the LED channels instead — the same set
 * writeVirtualDimmer scales — so those are the owned ones there.
 */
export function effectOwnedChannels(effect: EffectDef, fixtures: FixtureDef[]): Set<number> {
  const channels = new Set<number>()
  const owned = effectOwnedAttributes(effect)
  if (!owned.length) return channels
  const byId = new Map(fixtures.map((f) => [f.id, f]))
  for (const fixtureId of effect.fixtureIds) {
    const fixture = byId.get(fixtureId)
    if (!fixture) continue
    const map = fixtureChannelMap(fixture)
    for (const attr of owned) {
      if (attr === 'colour') {
        for (const [key, offset] of Object.entries(map)) {
          if (COLOUR_BASES.some((base) => matchesBase(key, base))) channels.add(fixture.channelStart + offset)
        }
      } else if (attr === 'dimmer') {
        if (map.intensity !== undefined) {
          channels.add(fixture.channelStart + map.intensity)
        } else {
          for (const [key, offset] of Object.entries(map)) {
            if (isDimmerAttribute(key)) channels.add(fixture.channelStart + offset)
          }
        }
      } else {
        for (const [key, offset] of Object.entries(map)) {
          if (matchesBase(key, attr)) channels.add(fixture.channelStart + offset)
        }
      }
    }
  }
  return channels
}

/**
 * The DMX channels a cue's own effects own (Jake, 2 Dec 2026 —
 * Timeline/Cue v2 layering rule): inside one cue, an effect owns the
 * channels it animates, so the cue's static values for those channels
 * are ignored and the effect wins on them. Only effects in the given
 * (running) list count — a cue's effect that is not running owns
 * nothing. The caller passes the runtime effect list, so the strip
 * and the running set can never disagree.
 */
export function cueEffectOwnedChannels(cue: CueDef, effects: EffectDef[], fixtures: FixtureDef[]): Set<number> {
  const channels = new Set<number>()
  const ids = new Set(cue.effectIds ?? [])
  if (!ids.size) return channels
  for (const effect of effects) {
    if (!ids.has(effect.id)) continue
    for (const channel of effectOwnedChannels(effect, fixtures)) channels.add(channel)
  }
  return channels
}

/**
 * The same ownership strip in attribute space (Jake, 2 Dec 2026 —
 * Timeline v3): the attributes a marker's own effects own are dropped
 * from the marker's resolved static values before they merge into the
 * timeline layer, so the effect wins on the channels it animates. A
 * dimmer effect drops the intensity attribute on a fixture that has
 * one, and the LED attributes on a virtual-dimmer fixture (where the
 * effect scales the LEDs — the same set effectOwnedChannels reports
 * in channel space). A colour effect drops the base-colour attributes
 * only, never white / amber / UV / lime. Only effects in the given
 * list count, and only on the fixtures each effect covers.
 */
export function stripEffectOwnedAttributes(
  values: Record<string, Record<string, number>>,
  effectIds: string[],
  effects: EffectDef[],
  fixtures: FixtureDef[]
): Record<string, Record<string, number>> {
  const ids = new Set(effectIds)
  if (!ids.size) return values
  const byId = new Map(fixtures.map((f) => [f.id, f]))
  const drop = new Map<string, Set<string>>()
  const dropAttr = (fixtureId: string, attr: string) => {
    const set = drop.get(fixtureId) ?? new Set<string>()
    set.add(attr)
    drop.set(fixtureId, set)
  }
  for (const effect of effects) {
    if (!ids.has(effect.id)) continue
    for (const owned of effectOwnedAttributes(effect)) {
      for (const fixtureId of effect.fixtureIds) {
        const fixture = byId.get(fixtureId)
        if (!fixture) continue
        const map = fixtureChannelMap(fixture)
        if (owned === 'colour') {
          for (const key of Object.keys(map)) {
            if (COLOUR_BASES.some((base) => matchesBase(key, base))) dropAttr(fixtureId, key)
          }
        } else if (owned === 'dimmer') {
          if (map.intensity !== undefined) {
            dropAttr(fixtureId, 'intensity')
          } else {
            // No intensity channel: the effect scales the LEDs, so it
            // owns the LED attributes — and the virtual 'intensity'
            // attribute too, which is not a channel-map key but still
            // scales those LEDs when the values are computed. Without
            // this, a static Full on a virtual-dimmer fixture would
            // write full-brightness LEDs over the effect.
            dropAttr(fixtureId, 'intensity')
            for (const key of Object.keys(map)) {
              if (isDimmerAttribute(key)) dropAttr(fixtureId, key)
            }
          }
        } else {
          for (const key of Object.keys(map)) {
            if (matchesBase(key, owned)) dropAttr(fixtureId, key)
          }
        }
      }
    }
  }
  if (!drop.size) return values
  const result: Record<string, Record<string, number>> = {}
  for (const [fixtureId, patch] of Object.entries(values)) {
    const dropped = drop.get(fixtureId)
    if (!dropped) { result[fixtureId] = patch; continue }
    const next: Record<string, number> = {}
    for (const [attr, value] of Object.entries(patch)) if (!dropped.has(attr)) next[attr] = value
    if (Object.keys(next).length) result[fixtureId] = next
  }
  return result
}
