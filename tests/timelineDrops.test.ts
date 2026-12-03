// The timeline drop decode (Jake, 2 Dec 2026 — Timeline v3): the
// strip's waveform drop and the marker inspector's contents drop
// share one decode, so both accept the same payloads — a Live button
// / cuelist step reference, a palette payload, or a legacy preset.
import { describe, expect, it } from 'vitest'
import { decodeTimelineDrop, newMarkerTiming, TIMELINE_FLASH_SEC } from '../src/renderer/src/lib/timelineDrops'
import { encodeTimelineRef, TIMELINE_DROP_MIME, TIMELINE_REF_MIME } from '../src/shared/timeline'
import { encodeLiveDrop, LEGACY_PRESET_MIME, LIVE_DROP_MIME } from '../src/renderer/src/lib/liveDrops'

const dragEvent = (data: Record<string, string>) => ({
  dataTransfer: { getData: (type: string) => data[type] ?? '' }
}) as unknown as React.DragEvent

describe('decodeTimelineDrop', () => {
  it('decodes a Live button / cuelist step reference, keeping the source ref for the fade', () => {
    const ref = { kind: 'cue', pageId: 'page', controlId: 'b1' } as const
    const drop = decodeTimelineDrop(dragEvent({ [TIMELINE_REF_MIME]: encodeTimelineRef(ref) }))
    expect(drop).toEqual({ refs: [ref], sourceRef: ref })
  })

  it('decodes a palette payload into references, with no source ref', () => {
    const drop = decodeTimelineDrop(dragEvent({ [TIMELINE_DROP_MIME]: encodeLiveDrop({ presetIds: ['p1', 'p2'], sequenceIds: ['s1'], effectIds: ['e1'] }) }))
    expect(drop).toEqual({
      refs: [
        { kind: 'preset', presetId: 'p1' },
        { kind: 'preset', presetId: 'p2' },
        { kind: 'sequence', sequenceId: 's1' },
        { kind: 'effect', effectId: 'e1' }
      ]
    })
  })

  it('decodes a legacy single preset', () => {
    const drop = decodeTimelineDrop(dragEvent({ [LEGACY_PRESET_MIME]: 'p1' }))
    expect(drop).toEqual({ refs: [{ kind: 'preset', presetId: 'p1' }] })
  })

  it('accepts the Live drop MIME too (a preset-only button drags its own lists)', () => {
    const drop = decodeTimelineDrop(dragEvent({ [LIVE_DROP_MIME]: encodeLiveDrop({ presetIds: ['p1'], sequenceIds: [], effectIds: [] }) }))
    expect(drop).toEqual({ refs: [{ kind: 'preset', presetId: 'p1' }] })
  })

  it('returns null for garbage and for a payload with nothing to trigger', () => {
    expect(decodeTimelineDrop(dragEvent({ [TIMELINE_REF_MIME]: 'not-a-ref' }))).toBeNull()
    expect(decodeTimelineDrop(dragEvent({ [TIMELINE_DROP_MIME]: encodeLiveDrop({ presetIds: [], sequenceIds: [], effectIds: [] }) }))).toBeNull()
    expect(decodeTimelineDrop(dragEvent({}))).toBeNull()
  })
})

describe('new marker timing', () => {
  it('makes a Flash button a short instant flash and anything else a fade-in hold', () => {
    expect(newMarkerTiming(1500, 10, true)).toEqual({ fadeMs: 0, endSec: 10 + TIMELINE_FLASH_SEC })
    expect(newMarkerTiming(1500, 10, false)).toEqual({ fadeMs: 1500 })
  })
})
