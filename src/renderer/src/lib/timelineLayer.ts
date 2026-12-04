import { completeBaseColour, fanPresetFixtureValues, resolveCueValues } from '@shared/cueResolution'
import type { CueDef, CueListDef, EffectDef, FixtureDef, ShowDef, TimelineMarkerDef, TimelineRef } from '@shared/types'
import { stripEffectOwnedAttributes } from './effectOwnership'

/**
 * The Timeline layer (Jake, 2 Dec 2026 — Timeline v3): markers layer
 * on top of the running look instead of replacing it. The layer is
 * session-only, owned by the timeline, and derived — the store keeps
 * only which markers have fired (in firing order) plus the fade of
 * the last one; the values are resolved here from the live sources
 * every time, so editing a preset, a step's cue or a button's cue is
 * automatically what the marker fires (a marker is just a reference
 * to those items, never a copy).
 *
 * A marker's contents apply scoped to exactly the properties it
 * carries: a later marker overwrites the same fixture + attribute,
 * anything it does not carry keeps running underneath, and stopping
 * the timeline (or the track ending) clears the whole layer so the
 * rig returns to the underlying look.
 */

/** Session-only layer state: which markers have fired, in order. */
export interface TimelineLayerState {
  songId: string | null
  firedMarkerIds: string[]
  /** Fade (ms) of the last marker to fire — the transition into the layer's current values. */
  fadeMs: number
  lastFiredMarkerId: string | null
  transitionTimeSec?: number
}

export const emptyTimelineLayer = (): TimelineLayerState => ({
  songId: null,
  firedMarkerIds: [],
  fadeMs: 0,
  lastFiredMarkerId: null
})

export type TimelineRefSummary = {
  /** Stable key for the chip (the ref, encoded). */
  key: string
  label: string
  kind: TimelineRef['kind']
  /** The reference itself, for removal. */
  ref: TimelineRef
}

export function timelineRefKey(ref: TimelineRef): string {
  switch (ref.kind) {
    case 'preset': return `preset:${ref.presetId}`
    case 'effect': return `effect:${ref.effectId}`
    case 'sequence': return `sequence:${ref.sequenceId}`
    case 'cue': return `cue:${ref.pageId}:${ref.controlId}`
    case 'step': return `step:${ref.listId}:${ref.stepId}`
  }
}

export function sameTimelineRef(a: TimelineRef, b: TimelineRef): boolean {
  return timelineRefKey(a) === timelineRefKey(b)
}

/** The cue a marker references (Jake, 2 Dec 2026 — the marker
 *  inspector shows the cue's Get Info directly, never the cue's name
 *  as a reference row): the marker's single cue / step reference,
 *  resolved live to the cue itself plus which holder owns it, so an
 *  edit through the inspector lands in that one holder's copy. A
 *  marker with no cue / step reference has no cue. A marker that
 *  somehow holds two cue references (a pre-fix show) resolves to the
 *  first — the store and the migration keep only one. */
export interface ResolvedMarkerCue {
  cue: CueDef
  holder: { kind: 'button'; pageId: string; controlId: string } | { kind: 'step'; listId: string; stepId: string }
}

export function resolveMarkerCue(
  marker: TimelineMarkerDef,
  show: ShowDef | null,
  cueLists: CueListDef[]
): ResolvedMarkerCue | null {
  for (const ref of marker.refs ?? []) {
    if (ref.kind === 'cue') {
      const control = show?.livePages?.find((p) => p.id === ref.pageId)?.controls.find((c) => c.id === ref.controlId)
      if (control?.cue) return { cue: control.cue, holder: { kind: 'button', pageId: ref.pageId, controlId: ref.controlId } }
    } else if (ref.kind === 'step') {
      const step = cueLists.find((l) => l.id === ref.listId)?.steps.find((s) => s.id === ref.stepId)
      if (step) return { cue: step.cue, holder: { kind: 'step', listId: ref.listId, stepId: ref.stepId } }
    }
  }
  return null
}

/** A marker's references, resolved live to their display names.
 *  Dangling references (their source was deleted) are skipped — the
 *  delete actions clean them out of the marker, so this is only a
 *  safety net for a show that has not been saved since. */
export function markerRefSummaries(
  marker: TimelineMarkerDef,
  show: ShowDef | null,
  cueLists: CueListDef[]
): TimelineRefSummary[] {
  const summaries: TimelineRefSummary[] = []
  for (const ref of marker.refs ?? []) {
    if (ref.kind === 'preset') {
      const preset = show?.presets?.find((p) => p.id === ref.presetId)
      if (preset) summaries.push({ key: timelineRefKey(ref), label: preset.name, kind: 'preset', ref })
    } else if (ref.kind === 'effect') {
      const effect = show?.effects?.find((e) => e.id === ref.effectId)
      if (effect) summaries.push({ key: timelineRefKey(ref), label: effect.name, kind: 'effect', ref })
    } else if (ref.kind === 'sequence') {
      const sequence = show?.sequences?.find((s) => s.id === ref.sequenceId)
      if (sequence) summaries.push({ key: timelineRefKey(ref), label: sequence.name, kind: 'sequence', ref })
    } else if (ref.kind === 'cue') {
      const control = show?.livePages?.find((p) => p.id === ref.pageId)?.controls.find((c) => c.id === ref.controlId)
      if (control?.cue) summaries.push({ key: timelineRefKey(ref), label: control.name || control.cue.name, kind: 'cue', ref })
    } else if (ref.kind === 'step') {
      const step = cueLists.find((l) => l.id === ref.listId)?.steps.find((s) => s.id === ref.stepId)
      if (step) summaries.push({ key: timelineRefKey(ref), label: step.cue.name, kind: 'step', ref })
    }
  }
  return summaries
}

/** The marker's flag label: its references' names, joined the way a
 *  cue's contents read ("Red + Strobe"), or "Empty marker" when
 *  nothing resolves (a dangling marker, about to be cleaned up). */
export function markerLabel(
  marker: TimelineMarkerDef,
  show: ShowDef | null,
  cueLists: CueListDef[]
): string {
  const labels = markerRefSummaries(marker, show, cueLists).map((s) => s.label)
  return labels.join(' + ') || 'Empty marker'
}

export interface ResolvedMarker {
  /** Static attribute values, per fixture, in ref order (later wins). */
  values: Record<string, Record<string, number>>
  /** Effects the marker starts (effect refs + its cue refs' effects). */
  effectIds: string[]
  /** Sequences the marker runs (sequence refs + its cue refs'). */
  sequenceIds: string[]
}

/** One marker's references, resolved live from their sources. A cue
 *  ref contributes its cue's resolved values (presets in order, then
 *  ad-hoc) plus the cue's effects and sequences; a preset ref
 *  contributes that preset's values (fanned and colour-completed,
 *  like a cue's preset); effect / sequence refs contribute only
 *  their ids. The marker's own effects own the attributes they
 *  animate, so the static values for those attributes are stripped
 *  before they merge (the v2 rule, per marker). */
export function resolveMarkerRefs(
  marker: TimelineMarkerDef,
  show: ShowDef | null,
  cueLists: CueListDef[],
  fixtures: FixtureDef[],
  effects: EffectDef[],
  stripOwned = true
): ResolvedMarker {
  const presets = show?.presets ?? []
  const values: Record<string, Record<string, number>> = {}
  const effectIds: string[] = []
  const sequenceIds: string[] = []
  const takeValues = (patch: Record<string, Record<string, number>>) => {
    for (const [fixtureId, attrs] of Object.entries(patch)) {
      values[fixtureId] = { ...(values[fixtureId] ?? {}), ...attrs }
    }
  }
  const takeCue = (cue: CueDef) => {
    takeValues(resolveCueValues(cue, presets, fixtures))
    for (const id of cue.effectIds ?? []) if (!effectIds.includes(id)) effectIds.push(id)
    for (const id of cue.sequenceIds ?? []) if (!sequenceIds.includes(id)) sequenceIds.push(id)
  }
  for (const ref of marker.refs ?? []) {
    if (ref.kind === 'preset') {
      const preset = presets.find((p) => p.id === ref.presetId)
      if (preset) takeValues(completeBaseColour(fanPresetFixtureValues(preset.fixtureValues ?? {}, fixtures), fixtures))
    } else if (ref.kind === 'effect') {
      if (effects.some((e) => e.id === ref.effectId) && !effectIds.includes(ref.effectId)) effectIds.push(ref.effectId)
    } else if (ref.kind === 'sequence') {
      if ((show?.sequences ?? []).some((s) => s.id === ref.sequenceId) && !sequenceIds.includes(ref.sequenceId)) sequenceIds.push(ref.sequenceId)
    } else if (ref.kind === 'cue') {
      const control = show?.livePages?.find((p) => p.id === ref.pageId)?.controls.find((c) => c.id === ref.controlId)
      if (control?.cue) takeCue(control.cue)
    } else if (ref.kind === 'step') {
      const step = cueLists.find((l) => l.id === ref.listId)?.steps.find((s) => s.id === ref.stepId)
      if (step) takeCue(step.cue)
    }
  }
  return {
    values: stripOwned ? stripEffectOwnedAttributes(values, effectIds, effects, fixtures) : values,
    effectIds,
    sequenceIds
  }
}

export interface ResolvedTimelineLayer {
  /** Merged static values, per fixture: later markers win per attribute. */
  values: Record<string, Record<string, number>>
  /** Effects the layer starts, deduplicated across fired markers. */
  effectIds: string[]
  /** Sequences the layer runs, deduplicated across fired markers. */
  sequenceIds: string[]
}

/** The whole layer, resolved from the fired markers in firing order.
 *  A marker that no longer exists (deleted since it fired) is
 *  skipped; its values stay out of the layer, so deleting a fired
 *  marker falls back to the underlying look for its properties.
 *  The layer-level ownership strip (Jake, 2 Dec 2026 — Timeline v3):
 *  an effect fired by ANY marker in the layer owns its channels
 *  across the whole layer, not just inside its own marker — a static
 *  dimmer from an earlier marker must not sit above a chase the
 *  later marker started (the per-marker strip in resolveMarkerRefs
 *  only covers values inside one marker). stripOwned false keeps the
 *  effect-owned attributes — the colour source a running Dimmer
 *  effect scales on a virtual-dimmer fixture. */
export function resolveTimelineLayer(
  markers: TimelineMarkerDef[],
  firedMarkerIds: string[],
  show: ShowDef | null,
  cueLists: CueListDef[],
  fixtures: FixtureDef[],
  effects: EffectDef[],
  stripOwned = true
): ResolvedTimelineLayer {
  const values: Record<string, Record<string, number>> = {}
  const effectIds: string[] = []
  const sequenceIds: string[] = []
  const byId = new Map(markers.map((m) => [m.id, m]))
  for (const markerId of firedMarkerIds) {
    const marker = byId.get(markerId)
    if (!marker) continue
    const resolved = resolveMarkerRefs(marker, show, cueLists, fixtures, effects, stripOwned)
    for (const [fixtureId, attrs] of Object.entries(resolved.values)) {
      values[fixtureId] = { ...(values[fixtureId] ?? {}), ...attrs }
    }
    for (const id of resolved.effectIds) if (!effectIds.includes(id)) effectIds.push(id)
    for (const id of resolved.sequenceIds) if (!sequenceIds.includes(id)) sequenceIds.push(id)
  }
  return { values: stripOwned ? stripEffectOwnedAttributes(values, effectIds, effects, fixtures) : values, effectIds, sequenceIds }
}

/** The effects the layer starts, deduplicated (for the runtime
 *  effect set in App.tsx). */
export function timelineLayerEffectIds(
  markers: TimelineMarkerDef[],
  firedMarkerIds: string[],
  show: ShowDef | null,
  cueLists: CueListDef[],
  fixtures: FixtureDef[],
  effects: EffectDef[]
): string[] {
  return resolveTimelineLayer(markers, firedMarkerIds, show, cueLists, fixtures, effects).effectIds
}

/** The sequences the layer runs, deduplicated (for the sequence
 *  wiring in App.tsx). */
export function timelineLayerSequenceIds(
  markers: TimelineMarkerDef[],
  firedMarkerIds: string[],
  show: ShowDef | null,
  cueLists: CueListDef[],
  fixtures: FixtureDef[],
  effects: EffectDef[]
): string[] {
  return resolveTimelineLayer(markers, firedMarkerIds, show, cueLists, fixtures, effects).sequenceIds
}
