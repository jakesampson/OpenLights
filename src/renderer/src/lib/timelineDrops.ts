/** Decode what a drag carries for the timeline (Jake, 2 Dec 2026 —
 *  Timeline v3): a Live cue button's cue or a cuelist step's cue
 *  (one reference, TIMELINE_REF_MIME), a palette payload or a
 *  preset-only button's own lists (several references), or a legacy
 *  single preset. Null when the drag carries nothing the timeline
 *  can use — a payload of only NDI Ambience, for example. The
 *  `sourceRef` is set when the drag was a single holder reference:
 *  the drop site uses it for a new marker's starting fade (the
 *  source cue's fade). Shared by the strip's waveform drop and the
 *  marker inspector's contents drop, so both accept the same
 *  payloads. */
import type { DragEvent } from 'react'
import { decodeTimelineRef, TIMELINE_DROP_MIME, TIMELINE_REF_MIME } from '@shared/timeline'
import { decodeLiveDrop, LEGACY_PRESET_MIME, LIVE_DROP_MIME } from './liveDrops'
import type { TimelineRef } from '@shared/types'

export type TimelineDrop = { refs: TimelineRef[]; sourceRef?: TimelineRef }

export function decodeTimelineDrop(event: DragEvent): TimelineDrop | null {
  const refText = event.dataTransfer.getData(TIMELINE_REF_MIME)
  if (refText) {
    const ref = decodeTimelineRef(refText)
    return ref ? { refs: [ref], sourceRef: ref } : null
  }
  const encoded = event.dataTransfer.getData(TIMELINE_DROP_MIME) || event.dataTransfer.getData(LIVE_DROP_MIME)
  const legacy = !encoded ? event.dataTransfer.getData(LEGACY_PRESET_MIME) : ''
  const payload = encoded ? decodeLiveDrop(encoded) : legacy ? { presetIds: [legacy], sequenceIds: [], effectIds: [] } : null
  if (!payload) return null
  const refs: TimelineRef[] = [
    ...payload.presetIds.map((presetId): TimelineRef => ({ kind: 'preset', presetId })),
    ...payload.sequenceIds.map((sequenceId): TimelineRef => ({ kind: 'sequence', sequenceId })),
    ...payload.effectIds.map((effectId): TimelineRef => ({ kind: 'effect', effectId }))
  ]
  return refs.length ? { refs } : null
}
