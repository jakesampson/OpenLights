// Timeline/Cue v2 (Jake, 2 Dec 2026): a cue can hold effects — a
// dimmer strobe effect plus a static red colour in one cue item.
// Firing the cue starts the effects; deactivating it stops them.
// Timeline markers hold references to cues (Jake, 2 Dec 2026 —
// Timeline v3: the marker is just a reference, never a copy).
import { describe, expect, it, vi } from 'vitest'
import { activeCueEffectIds, activeLiveEffectIds, applyLiveDrop, type LiveDropPayload } from '../src/renderer/src/lib/liveDrops'
import { activeOwnedEffects, cueEffectOwnedChannels, effectOwnedAttributes, effectOwnedChannels } from '../src/renderer/src/lib/effectOwnership'
import { applyCueContents, applyCueDefContents } from '../src/renderer/src/lib/cueContents'
import { migrateShow } from '../src/shared/migrations'
import { useShowStore } from '../src/renderer/src/stores/showStore'
import type { CueDef, EffectDef, FixtureDef, LivePage, ShowDef } from '../src/shared/types'
vi.stubGlobal('window', { electronAPI: { setChannels: vi.fn() } }); vi.stubGlobal('cancelAnimationFrame', vi.fn()); vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))

const s = () => useShowStore.getState()

// W1: SlimPAR Q12BT 4ch — red 1, green 2, blue 3, amber 4 (no dimmer
// channel, so it is a virtual-dimmer fixture). D1: single dimmer —
// intensity 20. M1: moving head — intensity 30, pan 31, tilt 32,
// red 33, green 34, blue 35, gobo 36, strobe 37. P1: pixel bar —
// red..blue4 on 40..51, intensity 52.
const fixtures: FixtureDef[] = [
  { id: 'w1', name: 'W1', type: 'rgba-4ch', channelStart: 1, channels: 4 },
  { id: 'd1', name: 'D1', type: 'dimmer', channelStart: 20, channels: 1 },
  { id: 'm1', name: 'M1', type: 'moving-head', channelStart: 30, channels: 8 },
  { id: 'p1', name: 'P1', type: 'pixel-bar-17ch', channelStart: 40, channels: 17 }
]

const base = (overrides: Partial<EffectDef>): EffectDef => ({
  id: 'fx', name: 'Fx', fixtureIds: ['w1'], attribute: 'intensity', waveform: 'sine',
  speed: 1, syncToBpm: false, size: 255, offset: 0, enabled: true, phaseSpread: 0, ...overrides
})
const strobe = base({ id: 'fx-strobe', name: 'Strobe', kind: 'pattern', attribute: 'intensity', waveform: 'square', fixtureIds: ['w1', 'd1'] })
const colourChase = base({ id: 'fx-colour', name: 'Colour Chase', kind: 'pattern', attribute: 'color', fixtureIds: ['w1'] })
const rainbow = base({ id: 'fx-rainbow', name: 'Rainbow', kind: 'curve', attribute: 'color', fixtureIds: ['w1'], curveComponents: [
  { component: 'hue', points: [], curvedSegments: [] },
  { component: 'saturation', points: [], curvedSegments: [] },
  { component: 'brightness', points: [], curvedSegments: [] }
] })
const bowTie = base({ id: 'fx-bowtie', name: 'Bow Tie', kind: 'movement', attribute: 'position', movementPathId: 'path-circle', fixtureIds: ['m1'] })
const redOsc = base({ id: 'fx-red', name: 'Red Osc', attribute: 'red', fixtureIds: ['w1'] })

function testShow(): ShowDef {
  return {
    id: 'show', name: 'Test', createdAt: 0, updatedAt: 0, masterIntensity: 255,
    fixtures,
    presets: [
      { id: 'preset-red', name: 'Red', category: 'color', fixtureValues: { w1: { red: 255, green: 0, blue: 0 }, d1: { intensity: 255 } } }
    ],
    sequences: [],
    effects: [strobe, colourChase],
    livePages: [{ id: 'page', name: 'Page', controls: [
      { id: 'b1', name: 'Strobe Red', type: 'push', cue: { id: 'cue-btn', name: 'Strobe Red', presetIds: ['preset-red'], sequenceIds: [], effectIds: ['fx-strobe'], fixtureValues: {}, fadeMs: 500 }, presetIds: [], x: 0, y: 0 },
      { id: 'b2', name: 'Colour', type: 'push', cue: { id: 'cue-btn2', name: 'Colour', presetIds: [], sequenceIds: [], effectIds: ['fx-colour'], fixtureValues: {}, fadeMs: 500 }, presetIds: [], x: 0, y: 100 }
    ] }],
    cueLists: [{ id: 'list1', name: 'List', steps: [{ id: 's1', cue: { id: 'cue-step', name: '001 New Cue', presetIds: [], sequenceIds: [], effectIds: ['fx-strobe'], fixtureValues: {}, fadeMs: 500 }, fadeMs: 500, holdMs: 0 }] }],
    timelines: [{ id: 'song1', name: 'Song', bpm: 113, markers: [{ id: 'm1', timeSec: 5, fadeMs: 500, refs: [{ kind: 'effect', effectId: 'fx-strobe' }, { kind: 'effect', effectId: 'fx-colour' }] }] }],
    automations: []
  }
}

const effectPayload = (effectIds: string[]): LiveDropPayload => ({
  presetIds: [], sequenceIds: [], effectIds, effectNames: Object.fromEntries(effectIds.map((id) => [id, id]))
})

describe('getting an effect into a cue', () => {
  it('dropping an effect onto a cue button merges it into the button cue (and deduplicates)', () => {
    const page: LivePage = { id: 'page', name: 'Page', controls: [
      { id: 'c1', name: 'Strobe Red', type: 'push', presetIds: [], cue: { id: 'cue1', name: 'Strobe Red', presetIds: ['p1'], sequenceIds: [], fixtureValues: {}, fadeMs: 0 } }
    ] }
    const { page: next } = applyLiveDrop(page, effectPayload(['fx-strobe']), { kind: 'cue', cueId: 'c1' }, () => 'id')
    expect(next.controls[0].cue?.effectIds).toEqual(['fx-strobe'])
    expect(next.controls[0].cue?.presetIds).toEqual(['p1'])
    const again = applyLiveDrop(next, effectPayload(['fx-strobe']), { kind: 'cue', cueId: 'c1' }, () => 'id')
    expect(again.page.controls[0].cue?.effectIds).toEqual(['fx-strobe'])
  })

  it('the store drop onto a button cue and onto a step cue both merge the effect', () => {
    s().setShow(testShow())
    // A fresh cue with no effects yet: drop the colour effect onto the
    // button, and the strobe onto the step (addressed by cue id).
    s().dropOnLivePage(effectPayload(['fx-colour']), { kind: 'cue', cueId: 'cue-btn' })
    expect(s().show!.livePages![0].controls[0].cue?.effectIds).toEqual(['fx-strobe', 'fx-colour'])
    s().dropOnLivePage(effectPayload(['fx-colour']), { kind: 'cue', cueId: 'cue-step' })
    expect(s().cueLists[0].steps[0].cue.effectIds).toEqual(['fx-strobe', 'fx-colour'])
  })

  it('dropping Ambience onto a cue still does nothing (Ambience is not an effect)', () => {
    const page: LivePage = { id: 'page', name: 'Page', controls: [
      { id: 'c1', name: 'Strobe Red', type: 'push', presetIds: [], cue: { id: 'cue1', name: 'Strobe Red', presetIds: ['p1'], sequenceIds: [], fixtureValues: {}, fadeMs: 0 } }
    ] }
    const { page: next } = applyLiveDrop(page, { presetIds: [], sequenceIds: [], effectIds: [], ndiAmbience: true }, { kind: 'cue', cueId: 'c1' }, () => 'id')
    expect(next).toBe(page)
  })

  it('a marker referencing a cue with effects resolves those effects (Jake, 2 Dec 2026 — Timeline v3: the marker is just a reference to the button)', () => {
    s().setShow(testShow())
    const songId = s().show!.timelines![0].id
    const markerId = s().addTimelineMarkerFromRef(songId, 8, { kind: 'cue', pageId: 'page', controlId: 'b1' }, 800)
    expect(markerId).toBeTruthy()
    const marker = s().show!.timelines![0].markers.find((m) => m.id === markerId)!
    expect(marker.refs).toEqual([{ kind: 'cue', pageId: 'page', controlId: 'b1' }])
    // The referenced cue still holds the strobe — the marker never
    // copied it, so the effect resolves live from the button.
    expect(s().show!.livePages![0].controls[0].cue?.effectIds).toEqual(['fx-strobe'])
  })

  it('the inspector add/remove-effect commands edit the cue (and the button lists)', () => {
    const cue: CueDef = { id: 'cue1', name: 'Cue', presetIds: [], sequenceIds: [], fixtureValues: {}, fadeMs: 0 }
    expect(applyCueDefContents(cue, { type: 'add-effect', id: 'fx-strobe' }).effectIds).toEqual(['fx-strobe'])
    expect(applyCueDefContents({ ...cue, effectIds: ['fx-strobe'] }, { type: 'remove-effect', id: 'fx-strobe' }).effectIds).toEqual([])
    expect(applyCueContents({ id: 'b1', name: 'B', type: 'push', presetIds: [] }, { type: 'add-effect', id: 'fx-strobe' }).effectIds).toEqual(['fx-strobe'])
  })
})

describe('activation: a cue starts its effects', () => {
  const pages: LivePage[] = [
    { id: 'a', name: 'A', controls: [
      { id: 'b1', name: 'Strobe Red', type: 'push', presetIds: [], cue: { id: 'cue-btn', name: 'Strobe Red', presetIds: [], sequenceIds: [], effectIds: ['fx-strobe'], fixtureValues: {}, fadeMs: 0 } },
      { id: 'b2', name: 'Colour', type: 'push', presetIds: [], cue: { id: 'cue-btn2', name: 'Colour', presetIds: [], sequenceIds: [], effectIds: ['fx-colour'], fixtureValues: {}, fadeMs: 0 } }
    ] },
    { id: 'b', name: 'B', controls: [
      { id: 'b3', name: 'Also Strobe', type: 'push', presetIds: [], cue: { id: 'cue-btn3', name: 'Also Strobe', presetIds: [], sequenceIds: [], effectIds: ['fx-strobe'], fixtureValues: {}, fadeMs: 0 } },
      { id: 'b4', name: 'Plain', type: 'push', presetIds: [] }
    ] }
  ]

  it('collects effect ids from lit buttons cues, deduplicated across pages', () => {
    expect(activeCueEffectIds(pages, { b1: 255, b2: 0, b3: 128 })).toEqual(['fx-strobe'])
    expect(activeCueEffectIds(pages, { b1: 255, b2: 255, b3: 255 })).toEqual(['fx-strobe', 'fx-colour'])
    expect(activeCueEffectIds(pages, { b1: 0, b3: 0 })).toEqual([])
    expect(activeCueEffectIds(pages, { b4: 255 })).toEqual([])
  })

  it('ref-counts through the running-effect set: a shared effect stays forced on while either holder is lit', () => {
    // Both effects are off in the palette (enabled: false) — only the
    // cue path can force them on, so the enabled flag proves which the
    // runtime is actually running.
    const off = [base({ ...strobe, enabled: false }), base({ ...colourChase, enabled: false })]
    const running = (active: Record<string, number>) => {
      const liveEffects = [...activeLiveEffectIds(pages, active), ...activeCueEffectIds(pages, active)]
      return activeOwnedEffects(off, { presets: [], sequences: [], cues: {}, liveEffects })
    }
    const one = running({ b1: 255 })
    expect(one.find((e) => e.id === 'fx-strobe')?.enabled).toBe(true)
    expect(one.find((e) => e.id === 'fx-colour')?.enabled).toBe(false)
    const both = running({ b1: 255, b3: 255 })
    expect(both.find((e) => e.id === 'fx-strobe')?.enabled).toBe(true)
    const sharedOff = running({ b1: 0, b3: 255 })
    expect(sharedOff.find((e) => e.id === 'fx-strobe')?.enabled).toBe(true)
    const none = running({ b1: 0, b2: 0, b3: 0 })
    expect(none.every((e) => e.enabled === false)).toBe(true)
  })
})

describe('layering: inside one cue the effect owns the channels it animates', () => {
  it('a dimmer effect owns the LED channels on a virtual-dimmer fixture, and only the intensity channel on a physical-dimmer one', () => {
    expect(effectOwnedAttributes(strobe)).toEqual(['dimmer'])
    expect([...effectOwnedChannels(strobe, fixtures)].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 20])
    // The pixel bar has its own intensity channel, so the dimmer
    // effect owns that alone — not its twelve LED channels.
    expect([...effectOwnedChannels(base({ ...strobe, fixtureIds: ['p1'] }), fixtures)]).toEqual([52])
  })

  it('a colour effect owns the RGB channels — never white / amber / UV / lime', () => {
    expect(effectOwnedAttributes(colourChase)).toEqual(['colour'])
    expect([...effectOwnedChannels(colourChase, fixtures)].sort((a, b) => a - b)).toEqual([1, 2, 3])
    // A colour curve (hue / saturation / brightness components) owns
    // the same colour family.
    expect(effectOwnedAttributes(rainbow)).toEqual(['colour'])
    expect([...effectOwnedChannels(rainbow, fixtures)].sort((a, b) => a - b)).toEqual([1, 2, 3])
    // On the pixel bar the colour family is all twelve LED channels.
    expect([...effectOwnedChannels(base({ ...colourChase, fixtureIds: ['p1'] }), fixtures)].sort((a, b) => a - b))
      .toEqual([40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51])
  })

  it('a movement effect owns pan + tilt, and a legacy single-attribute effect owns just that attribute', () => {
    expect(effectOwnedAttributes(bowTie)).toEqual(['pan', 'tilt'])
    expect([...effectOwnedChannels(bowTie, fixtures)].sort((a, b) => a - b)).toEqual([31, 32])
    expect(effectOwnedAttributes(redOsc)).toEqual(['red'])
    expect([...effectOwnedChannels(redOsc, fixtures)]).toEqual([1])
  })

  it('a cue strip is the union of its running effects, and only the running ones', () => {
    const cue: CueDef = { id: 'cue1', name: 'Strobe Red', presetIds: [], sequenceIds: [], effectIds: ['fx-strobe', 'fx-colour'], fixtureValues: {}, fadeMs: 0 }
    // Both running: dimmer (W1 LED + D1 intensity) plus colour (W1 RGB)
    // — the colour effect adds nothing new on W1, the dimmer effect
    // already owns its LED channels (it scales them).
    expect([...cueEffectOwnedChannels(cue, [strobe, colourChase], fixtures)].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 20])
    // Only the strobe running: the same set — the colour effect is not
    // running so it owns nothing, and the dimmer effect still owns the
    // LED channels it scales. The cue's static red is stripped from its
    // own patch, but the effect carries the cue's red as its base colour,
    // so the rig still shows red while the dimmer strobes.
    expect([...cueEffectOwnedChannels(cue, [strobe], fixtures)].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 20])
    // Only the colour effect running: the dimmer channel (20) is free
    // again, so a static dimmer value in the cue would reach the rig.
    expect([...cueEffectOwnedChannels(cue, [colourChase], fixtures)].sort((a, b) => a - b)).toEqual([1, 2, 3])
    // A cue with no effects owns nothing.
    expect(cueEffectOwnedChannels({ ...cue, effectIds: [] }, [strobe, colourChase], fixtures).size).toBe(0)
    expect(cueEffectOwnedChannels({ ...cue, effectIds: undefined }, [strobe, colourChase], fixtures).size).toBe(0)
  })
})

describe('deleting an effect strips it from every cue', () => {
  it('removeEffect strips the id from button cues, step cues and marker references', () => {
    s().setShow(testShow())
    s().removeEffect('fx-strobe')
    expect(s().effects.map((e) => e.id)).toEqual(['fx-colour'])
    expect(s().show!.livePages![0].controls[0].cue?.effectIds).toEqual([])
    expect(s().show!.livePages![0].controls[1].cue?.effectIds).toEqual(['fx-colour'])
    expect(s().cueLists[0].steps[0].cue.effectIds).toEqual([])
    expect(s().show!.timelines![0].markers[0].refs).toEqual([{ kind: 'effect', effectId: 'fx-colour' }])
    // The other contents survive: the button keeps its preset.
    expect(s().show!.livePages![0].controls[0].cue?.presetIds).toEqual(['preset-red'])
  })
})

describe('migration heals dangling cue effect references', () => {
  it('drops effect ids that are not project effects from every holder cue, and keeps the valid ones', () => {
    const show = testShow()
    show.livePages![0].controls[0].cue!.effectIds = ['fx-strobe', 'gone']
    show.cueLists[0].steps[0].cue.effectIds = ['gone']
    show.timelines![0].markers[0].refs = [{ kind: 'effect', effectId: 'fx-colour' }, { kind: 'effect', effectId: 'gone' }]
    const migrated = migrateShow(show, [])
    expect(migrated.livePages![0].controls[0].cue?.effectIds).toEqual(['fx-strobe'])
    expect(migrated.cueLists[0].steps[0].cue.effectIds).toEqual([])
    expect(migrated.timelines![0].markers[0].refs).toEqual([{ kind: 'effect', effectId: 'fx-colour' }])
  })
})
