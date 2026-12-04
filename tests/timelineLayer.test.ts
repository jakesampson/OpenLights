// Timeline v3 (Jake, 2 Dec 2026): markers layer on top of the
// running look instead of replacing it. The layer is derived — the
// store keeps only which markers fired, and these pure helpers
// resolve their references live from the sources, merge them in
// firing order (a later marker wins per fixture + attribute), and
// strip the attributes a marker's own effects own. Editing a preset,
// a step's cue or a button's cue is automatically what the marker
// fires, because the marker is just a reference to those items.
import { describe, expect, it } from 'vitest'
import { markerLabel, markerRefSummaries, resolveMarkerRefs, resolveTimelineLayer } from '../src/renderer/src/lib/timelineLayer'
import type { CueListDef, EffectDef, FixtureDef, ShowDef, TimelineMarkerDef, TimelineRef } from '../src/shared/types'

// W1: SlimPAR Q12BT 4ch — red 1, green 2, blue 3, amber 4 (no dimmer
// channel, so it is a virtual-dimmer fixture). D1: single dimmer —
// intensity 20. M1: moving head — intensity 30, pan 31, tilt 32,
// red 33, green 34, blue 35, gobo 36, strobe 37.
const fixtures: FixtureDef[] = [
  { id: 'w1', name: 'W1', type: 'rgba-4ch', channelStart: 1, channels: 4 },
  { id: 'd1', name: 'D1', type: 'dimmer', channelStart: 20, channels: 1 },
  { id: 'm1', name: 'M1', type: 'moving-head', channelStart: 30, channels: 8 }
]

const effects: EffectDef[] = [
  { id: 'fx-strobe', name: 'Strobe', kind: 'pattern', attribute: 'intensity', waveform: 'square', fixtureIds: ['w1', 'd1'], speed: 1, syncToBpm: false, size: 255, offset: 0, enabled: true, phaseSpread: 0 },
  { id: 'fx-move', name: 'Bow Tie', kind: 'movement', attribute: 'position', movementPathId: 'path-circle', fixtureIds: ['m1'], speed: 1, syncToBpm: false, size: 255, offset: 0, enabled: true, phaseSpread: 0 },
  { id: 'fx-chase', name: 'K.I.T.T.', kind: 'pattern', pattern: 'chase', attribute: 'intensity', waveform: 'sine', fixtureIds: ['m1'], speed: 1, syncToBpm: true, size: 255, offset: 0, enabled: true, phaseSpread: 0 }
]

function testShow(): ShowDef {
  return {
    id: 'show', name: 'Test', createdAt: 0, updatedAt: 0, masterIntensity: 255,
    fixtures,
    presets: [
      { id: 'preset-red', name: 'Red', category: 'color', fixtureValues: { w1: { red: 255, green: 0, blue: 0 } } },
      { id: 'preset-blue', name: 'Blue', category: 'color', fixtureValues: { w1: { red: 0, green: 0, blue: 255 } } },
      { id: 'preset-full', name: 'Full On', category: 'intensity', fixtureValues: { w1: { intensity: 255 }, d1: { intensity: 255 } } },
      { id: 'preset-spots-off', name: 'Spots Off', category: 'intensity', fixtureValues: { d1: { intensity: 0 } } },
      { id: 'preset-spot', name: 'Spot', category: 'color', fixtureValues: { m1: { red: 255, green: 0, blue: 0, pan: 128, tilt: 64, intensity: 255 } } }
    ],
    sequences: [{ id: 'seq1', name: 'Rainbow', steps: [] }],
    effects,
    livePages: [{ id: 'page', name: 'Page', controls: [
      { id: 'b1', name: 'Warm Welcome', type: 'push', cue: { id: 'cue-btn', name: 'Warm Welcome', presetIds: ['preset-red'], sequenceIds: [], effectIds: [], fixtureValues: {}, fadeMs: 800 }, presetIds: [], x: 0, y: 0 }
    ] }],
    automations: []
  }
}

const cueLists: CueListDef[] = [
  { id: 'list1', name: 'List', steps: [{ id: 's1', cue: { id: 'cue-step', name: '001 Verse', presetIds: ['preset-blue'], sequenceIds: ['seq1'], effectIds: ['fx-strobe'], fixtureValues: {}, fadeMs: 500 }, fadeMs: 500, holdMs: 0 }] }
]

const marker = (id: string, timeSec: number, refs: TimelineRef[], fadeMs = 1000): TimelineMarkerDef => ({ id, timeSec, fadeMs, refs })
const presetRef = (presetId: string): TimelineRef => ({ kind: 'preset', presetId })

describe('resolveMarkerRefs', () => {
  it('resolves a preset reference to its values', () => {
    const resolved = resolveMarkerRefs(marker('m1', 5, [presetRef('preset-red')]), testShow(), cueLists, fixtures, effects)
    expect(resolved.values).toEqual({ w1: { red: 255, green: 0, blue: 0 } })
    expect(resolved.effectIds).toEqual([])
    expect(resolved.sequenceIds).toEqual([])
  })

  it('resolves effect and sequence references to their ids only', () => {
    const resolved = resolveMarkerRefs(marker('m1', 5, [{ kind: 'effect', effectId: 'fx-strobe' }, { kind: 'sequence', sequenceId: 'seq1' }]), testShow(), cueLists, fixtures, effects)
    expect(resolved.values).toEqual({})
    expect(resolved.effectIds).toEqual(['fx-strobe'])
    expect(resolved.sequenceIds).toEqual(['seq1'])
  })

  it('resolves a Live button cue reference through the button (values + its effects)', () => {
    const resolved = resolveMarkerRefs(marker('m1', 5, [{ kind: 'cue', pageId: 'page', controlId: 'b1' }]), testShow(), cueLists, fixtures, effects)
    expect(resolved.values).toEqual({ w1: { red: 255, green: 0, blue: 0 } })
  })

  it('resolves a cuelist step reference through the step (values + its effects and sequences)', () => {
    const resolved = resolveMarkerRefs(marker('m1', 5, [{ kind: 'step', listId: 'list1', stepId: 's1' }]), testShow(), cueLists, fixtures, effects)
    // The step's cue holds the strobe, and the strobe owns the LED
    // channels on the virtual-dimmer W1 — so the step's static blue
    // is stripped (the v2 rule, per marker) and the effect runs
    // instead, modulating the underlying colour.
    expect(resolved.values).toEqual({})
    expect(resolved.effectIds).toEqual(['fx-strobe'])
    expect(resolved.sequenceIds).toEqual(['seq1'])
  })

  it('skips a dangling reference (its source was deleted)', () => {
    const resolved = resolveMarkerRefs(marker('m1', 5, [presetRef('preset-gone'), presetRef('preset-red')]), testShow(), cueLists, fixtures, effects)
    expect(resolved.values).toEqual({ w1: { red: 255, green: 0, blue: 0 } })
  })

  it('editing the source is automatically what the marker fires — no re-drag', () => {
    const show = testShow()
    const m = marker('m1', 5, [presetRef('preset-red')])
    expect(resolveMarkerRefs(m, show, cueLists, fixtures, effects).values).toEqual({ w1: { red: 255, green: 0, blue: 0 } })
    // The preset's colour changes in place (the user edited it).
    const edited = { ...show, presets: show.presets!.map((p) => p.id === 'preset-red' ? { ...p, fixtureValues: { w1: { red: 0, green: 255, blue: 0 } } } : p) }
    expect(resolveMarkerRefs(m, edited, cueLists, fixtures, effects).values).toEqual({ w1: { red: 0, green: 255, blue: 0 } })
  })

  it('strips the attributes a marker own movement effect owns, and keeps the rest', () => {
    const resolved = resolveMarkerRefs(marker('m1', 5, [presetRef('preset-spot'), { kind: 'effect', effectId: 'fx-move' }]), testShow(), cueLists, fixtures, effects)
    expect(resolved.values).toEqual({ m1: { red: 255, green: 0, blue: 0, intensity: 255 } })
    expect(resolved.effectIds).toEqual(['fx-move'])
  })

  it('a dimmer effect owns the LED channels on a virtual-dimmer fixture, and the intensity on a physical one', () => {
    const resolved = resolveMarkerRefs(marker('m1', 5, [presetRef('preset-full'), { kind: 'effect', effectId: 'fx-strobe' }]), testShow(), cueLists, fixtures, effects)
    // W1's virtual dimmer is the LED channels — the strobe owns them,
    // so the Full preset's w1 values are gone; D1's intensity is
    // owned too, so nothing static is left — only the effect runs.
    expect(resolved.values).toEqual({})
    expect(resolved.effectIds).toEqual(['fx-strobe'])
    // stripOwned false keeps them — the effect's colour source.
    const kept = resolveMarkerRefs(marker('m1', 5, [presetRef('preset-full'), { kind: 'effect', effectId: 'fx-strobe' }]), testShow(), cueLists, fixtures, effects, false)
    expect(Object.keys(kept.values).length).toBeGreaterThan(0)
  })
})

describe('resolveTimelineLayer — markers layer, they do not replace', () => {
  it('marker B sets the dimmer while marker A colour keeps running', () => {
    const show = testShow()
    const markers = [
      marker('a', 5, [presetRef('preset-red')]),
      marker('b', 9, [presetRef('preset-full')])
    ]
    const layer = resolveTimelineLayer(markers, ['a', 'b'], show, cueLists, fixtures, effects)
    expect(layer.values).toEqual({
      w1: { red: 255, green: 0, blue: 0, intensity: 255 },
      d1: { intensity: 255 }
    })
  })

  it('a later marker overwrites the same property only — the rest keeps running', () => {
    const show = testShow()
    const markers = [
      marker('a', 5, [presetRef('preset-red')]),
      marker('b', 9, [presetRef('preset-blue')])
    ]
    const layer = resolveTimelineLayer(markers, ['a', 'b'], show, cueLists, fixtures, effects)
    expect(layer.values).toEqual({ w1: { red: 0, green: 0, blue: 255 } })
  })

  it('Spotlight Off switches off only the spotlights; the colour cue keeps running', () => {
    const show = testShow()
    const markers = [
      marker('on', 5, [presetRef('preset-red'), presetRef('preset-full')]),
      marker('off', 9, [presetRef('preset-spots-off')])
    ]
    const layer = resolveTimelineLayer(markers, ['on', 'off'], show, cueLists, fixtures, effects)
    expect(layer.values).toEqual({
      w1: { red: 255, green: 0, blue: 0, intensity: 255 },
      d1: { intensity: 0 }
    })
  })

  it('an effect from a later marker owns its channels across the whole layer — an earlier static dimmer does not mask it', () => {
    // The probe caught this (2 Dec 2026): a Bright 100% marker and a
    // K.I.T.T. chase marker fired together, and the chase was frozen
    // at full — the static intensity sat above the effect. The
    // per-marker strip only covers values inside one marker; the
    // layer-level strip drops the owned attribute from every fired
    // marker's values, so the effect is the only intensity source
    // while it runs. The colour and position from the earlier marker
    // survive — the chase owns intensity only, on a fixture that has
    // an intensity channel.
    const show = testShow()
    const markers = [
      marker('a', 5, [presetRef('preset-spot')]),
      marker('b', 9, [{ kind: 'effect', effectId: 'fx-chase' }])
    ]
    const layer = resolveTimelineLayer(markers, ['a', 'b'], show, cueLists, fixtures, effects)
    expect(layer.values).toEqual({ m1: { red: 255, green: 0, blue: 0, pan: 128, tilt: 64 } })
    expect(layer.effectIds).toEqual(['fx-chase'])
  })

  it('a marker deleted since it fired is skipped, so its properties fall back', () => {
    const show = testShow()
    const markers = [marker('a', 5, [presetRef('preset-red')])]
    const layer = resolveTimelineLayer(markers, ['a', 'gone'], show, cueLists, fixtures, effects)
    expect(layer.values).toEqual({ w1: { red: 255, green: 0, blue: 0 } })
  })

  it('deduplicates effects and sequences across fired markers', () => {
    const show = testShow()
    const markers = [
      marker('a', 5, [{ kind: 'step', listId: 'list1', stepId: 's1' }]),
      marker('b', 9, [{ kind: 'effect', effectId: 'fx-strobe' }, { kind: 'sequence', sequenceId: 'seq1' }])
    ]
    const layer = resolveTimelineLayer(markers, ['a', 'b'], show, cueLists, fixtures, effects)
    expect(layer.effectIds).toEqual(['fx-strobe'])
    expect(layer.sequenceIds).toEqual(['seq1'])
  })
})

describe('marker labels and summaries', () => {
  it('labels a marker from its resolved references', () => {
    const show = testShow()
    expect(markerLabel(marker('m1', 5, [presetRef('preset-red')]), show, cueLists)).toBe('Red')
    expect(markerLabel(marker('m1', 5, [presetRef('preset-red'), { kind: 'effect', effectId: 'fx-strobe' }]), show, cueLists)).toBe('Red + Strobe')
    expect(markerLabel(marker('m1', 5, [{ kind: 'step', listId: 'list1', stepId: 's1' }]), show, cueLists)).toBe('001 Verse')
    expect(markerLabel(marker('m1', 5, [{ kind: 'cue', pageId: 'page', controlId: 'b1' }]), show, cueLists)).toBe('Warm Welcome')
    expect(markerLabel(marker('m1', 5, [presetRef('preset-gone')]), show, cueLists)).toBe('Empty marker')
  })

  it('summarises the references with their kinds, skipping dangling ones', () => {
    const show = testShow()
    const summaries = markerRefSummaries(marker('m1', 5, [presetRef('preset-red'), { kind: 'effect', effectId: 'fx-strobe' }, presetRef('preset-gone')]), show, cueLists)
    expect(summaries.map((s) => [s.label, s.kind])).toEqual([['Red', 'preset'], ['Strobe', 'effect']])
    expect(summaries[0].ref).toEqual(presetRef('preset-red'))
  })
})
