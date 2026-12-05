// Timeline v3 (Jake, 2 Dec 2026): a marker holds only references to
// the items it was dragged from — a palette preset / effect /
// sequence, a Live button's cue or a cuelist step's cue — never a cue
// of its own. Firing a marker layers its references on top of the
// running look (the session-only timeline layer); deleting a
// referenced item drops that reference from the marker, and a marker
// left with no references is removed. These tests cover the store
// actions, the v7→v8 migration, the layer actions and the Playback-
// mode / app-lock gating.
import { describe, expect, it, vi } from 'vitest'
import { collectInlineCues, useShowStore } from '../src/renderer/src/stores/showStore'
import { resolveMarkerCue } from '../src/renderer/src/lib/timelineLayer'
import { migrateShow } from '../src/shared/migrations'
import { CURRENT_SCHEMA_VERSION } from '../src/shared/migrations'
import type { ShowDef, TimelineRef } from '../src/shared/types'
vi.stubGlobal('window', { electronAPI: { setChannels: vi.fn() } }); vi.stubGlobal('cancelAnimationFrame', vi.fn()); vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))

const s = () => useShowStore.getState()

function testShow(): ShowDef {
  const buttonCue = { id: 'cue-btn', name: 'Warm Welcome', presetIds: ['preset-red'], sequenceIds: [], fixtureValues: {}, fadeMs: 800 }
  const stepCue = { id: 'cue-step', name: '001 New Cue', presetIds: ['preset-blue'], sequenceIds: [], fixtureValues: {}, fadeMs: 500 }
  return {
    id: 'show', name: 'Test', createdAt: 0, updatedAt: 0, masterIntensity: 255,
    fixtures: [{ id: 'w1', name: 'W1', type: 'rgba-4ch', channelStart: 1, channels: 4, group: 'Wash' }],
    presets: [
      { id: 'preset-red', name: 'Red', category: 'color', fixtureValues: { w1: { red: 255, green: 0, blue: 0, intensity: 255 } } },
      { id: 'preset-blue', name: 'Blue', category: 'color', fixtureValues: { w1: { red: 0, green: 0, blue: 255, intensity: 255 } } }
    ],
    sequences: [{ id: 'seq1', name: 'Rainbow', steps: [] }],
    effects: [{ id: 'fx1', name: 'Strobe', fixtureIds: ['w1'], attribute: 'intensity', waveform: 'square', speed: 1, syncToBpm: false, size: 255, offset: 0, enabled: true, phaseSpread: 0 }],
    livePages: [{
      id: 'page', name: 'Page', controls: [
        { id: 'b1', name: 'Warm Welcome', type: 'push', cue: buttonCue, presetIds: [], x: 0, y: 0 },
        { id: 'b2', name: 'Blue', type: 'push', presetIds: ['preset-blue'], x: 0, y: 100 }
      ]
    }],
    cueLists: [
      { id: 'list1', name: 'List', steps: [{ id: 's1', cue: stepCue, fadeMs: 500, holdMs: 0 }] }
    ],
    automations: []
  }
}

const songs = () => s().show?.timelines ?? []
const song = () => songs()[0]
const markerAt = (index: number) => song().markers[index]
const presetRef = (presetId: string): TimelineRef => ({ kind: 'preset', presetId })
const cueRef = (): TimelineRef => ({ kind: 'cue', pageId: 'page', controlId: 'b1' })
const stepRef = (): TimelineRef => ({ kind: 'step', listId: 'list1', stepId: 's1' })

describe('schema migration', () => {
  it('migrates a show without timelines to schema v8 with an empty list', () => {
    const old = testShow() as unknown as Record<string, unknown>
    delete old.timelines
    old.schemaVersion = 6
    const migrated = migrateShow(old as unknown as ShowDef, [])
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    expect(migrated.timelines).toEqual([])
  })

  it('converts a v7 marker cue into references (v7→v8)', () => {
    const show = testShow()
    show.schemaVersion = 7
    show.timelines = [{
      id: 'song1', name: 'O Come', bpm: 113, markers: [{
        id: 'm1', timeSec: 5, endSec: 6.75,
        cue: { id: 'cue-old', name: 'Old', presetIds: ['preset-red'], sequenceIds: ['seq1'], effectIds: ['fx1'], fixtureValues: {}, fadeMs: 700 }
      }]
    }]
    const migrated = migrateShow(show, [])
    expect(migrated.schemaVersion).toBe(8)
    expect(migrated.timelines![0].markers).toEqual([{
      id: 'm1', timeSec: 5, endSec: 6.75, fadeMs: 700,
      refs: [presetRef('preset-red'), { kind: 'sequence', sequenceId: 'seq1' }, { kind: 'effect', effectId: 'fx1' }]
    }])
  })

  it('mints a preset for a v7 marker cue ad-hoc values, so the look survives as a reference', () => {
    const show = testShow()
    show.schemaVersion = 7
    show.timelines = [{
      id: 'song1', name: 'O Come', bpm: 113, markers: [{
        id: 'm1', timeSec: 5,
        cue: { id: 'cue-old', name: 'Warm', presetIds: [], sequenceIds: [], effectIds: [], fixtureValues: { w1: { red: 255 } }, fadeMs: 500 }
      }]
    }]
    const migrated = migrateShow(show, [])
    const marker = migrated.timelines![0].markers[0]
    expect(marker.refs).toEqual([presetRef('marker-preset-m1')])
    const minted = migrated.presets!.find((p) => p.id === 'marker-preset-m1')
    expect(minted).toMatchObject({ name: 'Marker: Warm', fixtureValues: { w1: { red: 255 } } })
  })

  it('drops a v7 marker whose cue held nothing', () => {
    const show = testShow()
    show.schemaVersion = 7
    show.timelines = [{
      id: 'song1', name: 'O Come', bpm: 113, markers: [{
        id: 'm1', timeSec: 5,
        cue: { id: 'cue-old', name: 'Empty', presetIds: [], sequenceIds: [], effectIds: [], fixtureValues: {}, fadeMs: 500 }
      }]
    }]
    expect(migrateShow(show, []).timelines![0].markers).toEqual([])
  })

  it('heals a v8 marker whose reference target is gone, and removes a marker left with none', () => {
    const show = testShow()
    show.schemaVersion = 8
    show.timelines = [{
      id: 'song1', name: 'O Come', bpm: 113, markers: [
        { id: 'm1', timeSec: 5, refs: [presetRef('preset-red'), presetRef('preset-gone')] },
        { id: 'm2', timeSec: 9, refs: [presetRef('preset-gone')] }
      ]
    }]
    const migrated = migrateShow(show, [])
    expect(migrated.timelines![0].markers).toEqual([
      { id: 'm1', timeSec: 5, refs: [presetRef('preset-red')] }
    ])
  })

  it('setShow migrates on load, so an old file opens with timelines: []', () => {
    const old = testShow() as unknown as Record<string, unknown>
    delete old.timelines
    s().setShow(old as unknown as ShowDef)
    expect(s().show?.timelines).toEqual([])
  })
})

describe('addTimelineSong / updateTimelineSong / removeTimelineSong', () => {
  it('adds a song with the 120 BPM default and returns its id', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('O Come, O Come Emmanuel', '/music/ocome.mp3')
    expect(id).toBeTruthy()
    expect(songs()).toHaveLength(1)
    expect(song()).toMatchObject({ id, name: 'O Come, O Come Emmanuel', audioPath: '/music/ocome.mp3', bpm: 120, markers: [] })
  })

  it('clamps the BPM to 30–300 and names an empty title', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('  ', '/music/x.mp3', 500)
    expect(song()).toMatchObject({ id, name: 'Untitled song', bpm: 300 })
    s().updateTimelineSong(id, { bpm: 20 })
    expect(song().bpm).toBe(30)
  })

  it('updates the cached duration and the audio path', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3', 113)
    s().updateTimelineSong(id, { durationSec: 259, audioPath: '/music/b.mp3' })
    expect(song()).toMatchObject({ durationSec: 259, audioPath: '/music/b.mp3' })
  })

  it('removing a song removes its markers and clears that song layer', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    s().applyTimelineMarker(id, markerId, 800)
    expect(s().timelineLayer.firedMarkerIds).toEqual([markerId])
    s().removeTimelineSong(id)
    expect(songs()).toEqual([])
    expect(s().timelineLayer).toEqual({ songId: null, firedMarkerIds: [], fadeMs: 0, lastFiredMarkerId: null })
  })

  it('ignores unknown songs', () => {
    s().setShow(testShow())
    s().updateTimelineSong('nope', { bpm: 100 })
    s().removeTimelineSong('nope')
    expect(songs()).toEqual([])
  })
})

describe('reorderTimelineSong', () => {
  it('moves a song to the requested position as one undoable edit and ignores locked edits', () => {
    s().setShow(testShow())
    const first = s().addTimelineSong('First', '/music/first.mp3')
    const second = s().addTimelineSong('Second', '/music/second.mp3')
    const third = s().addTimelineSong('Third', '/music/third.mp3')

    s().reorderTimelineSong(first, 2)
    expect(songs().map((item) => item.id)).toEqual([second, third, first])
    s().undo()
    expect(songs().map((item) => item.id)).toEqual([first, second, third])

    s().lockApp()
    try {
      s().reorderTimelineSong(first, 2)
      expect(songs().map((item) => item.id)).toEqual([first, second, third])
    } finally {
      s().unlockApp()
    }
  })
})

describe('addTimelineMarkerFromDrop / addTimelineMarkerFromRef', () => {
  it('makes one marker holding all the dropped references, with the 1000ms default fade', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    const markerId = s().addTimelineMarkerFromDrop(id, 10.5, [presetRef('preset-red'), presetRef('preset-blue'), { kind: 'effect', effectId: 'fx1' }])
    expect(markerId).toBeTruthy()
    expect(song().markers).toHaveLength(1)
    expect(markerAt(0)).toMatchObject({ id: markerId, timeSec: 10.5, fadeMs: 1000 })
    expect(markerAt(0).refs).toEqual([presetRef('preset-red'), presetRef('preset-blue'), { kind: 'effect', effectId: 'fx1' }])
  })

  it('keeps a caller-supplied fadeMs', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 3, [presetRef('preset-red')], 800)
    expect(markerAt(0).fadeMs).toBe(800)
  })

  it('returns null for an empty refs list', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    expect(s().addTimelineMarkerFromDrop(id, 5, [])).toBeNull()
    expect(song().markers).toEqual([])
  })

  it('keeps markers sorted by time', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 20, [presetRef('preset-red')])
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-blue')])
    expect(song().markers.map((m) => m.timeSec)).toEqual([5, 20])
  })

  it('places a marker referencing a Live button cue', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    const markerId = s().addTimelineMarkerFromRef(id, 8, cueRef(), 800)
    expect(markerId).toBeTruthy()
    expect(markerAt(0)).toMatchObject({ timeSec: 8, fadeMs: 800 })
    expect(markerAt(0).refs).toEqual([cueRef()])
    // The marker holds no copy: the button's cue is the only one.
    expect(collectInlineCues(s().show, s().cueLists).map((c) => c.id)).toEqual(['cue-btn', 'cue-step'])
  })

  it('places a marker referencing a cuelist step cue', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    expect(s().addTimelineMarkerFromRef(id, 8, stepRef(), 500)).toBeTruthy()
    expect(markerAt(0).refs).toEqual([stepRef()])
  })
})

describe('addToTimelineMarker / removeTimelineMarkerRef / removeTimelineMarker', () => {
  it('adds references to an existing marker, deduped', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    s().addToTimelineMarker(id, markerId, [presetRef('preset-blue'), presetRef('preset-red'), { kind: 'sequence', sequenceId: 'seq1' }])
    expect(markerAt(0).refs).toEqual([presetRef('preset-red'), presetRef('preset-blue'), { kind: 'sequence', sequenceId: 'seq1' }])
  })

  it('removes one reference and keeps the rest', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red'), presetRef('preset-blue')])
    const markerId = markerAt(0).id
    s().removeTimelineMarkerRef(id, markerId, presetRef('preset-red'))
    expect(markerAt(0).refs).toEqual([presetRef('preset-blue')])
  })

  it('removing the last reference removes the marker with it (it is only a pointer)', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    s().removeTimelineMarkerRef(id, markerId, presetRef('preset-red'))
    expect(song().markers).toEqual([])
  })

  it('moving a marker re-sorts the list', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    s().addTimelineMarkerFromDrop(id, 20, [presetRef('preset-blue')])
    const firstId = markerAt(0).id
    s().updateTimelineMarker(id, firstId, { timeSec: 30 })
    expect(song().markers.map((m) => m.timeSec)).toEqual([20, 30])
  })

  it('deleting a marker does not touch the items it references', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [cueRef(), presetRef('preset-red')])
    const markerId = markerAt(0).id
    s().removeTimelineMarker(id, markerId)
    expect(song().markers).toEqual([])
    expect(s().show?.livePages?.[0].controls[0].cue?.id).toBe('cue-btn')
    expect(s().presets.some((p) => p.id === 'preset-red')).toBe(true)
  })
})

describe('marker length (Jake, 2 Dec 2026 — endSec)', () => {
  it('stores a length, and clears it when the end is at or before the start', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    expect(markerAt(0).endSec).toBeUndefined()
    s().updateTimelineMarker(id, markerId, { endSec: 10 })
    expect(markerAt(0).endSec).toBe(10)
    // Dragging the right edge back to the start clears the length
    // (back to a point marker), never a zero-length span.
    s().updateTimelineMarker(id, markerId, { endSec: 5 })
    expect(markerAt(0).endSec).toBeUndefined()
    s().updateTimelineMarker(id, markerId, { endSec: 12 })
    expect(markerAt(0).endSec).toBe(12)
    s().updateTimelineMarker(id, markerId, { endSec: undefined })
    expect(markerAt(0).endSec).toBeUndefined()
    // A snapped end a hair past the start (snapToBeat's
    // floating-point residue — 60.00000000000001 for a 60s start)
    // still clears: a length under 1ms is not a length.
    s().updateTimelineMarker(id, markerId, { endSec: 10 })
    expect(markerAt(0).endSec).toBe(10)
    s().updateTimelineMarker(id, markerId, { endSec: 5.000000000000001 })
    expect(markerAt(0).endSec).toBeUndefined()
  })

  it('moving a length-marker keeps its end (the store guard uses the new start)', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    s().updateTimelineMarker(id, markerId, { endSec: 10 })
    s().updateTimelineMarker(id, markerId, { timeSec: 6 })
    expect(markerAt(0).timeSec).toBe(6)
    expect(markerAt(0).endSec).toBe(10)
  })
})

describe('the marker inspector (Jake, 2 Dec 2026 — setInspectorMarker)', () => {
  it('opens for a marker and closes when the marker is deleted', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    expect(s().inspectorMarker).toBeNull()
    s().setInspectorMarker({ songId: id, markerId })
    expect(s().inspectorMarker).toEqual({ songId: id, markerId })
    s().removeTimelineMarker(id, markerId)
    expect(s().inspectorMarker).toBeNull()
  })

  it('closes when the last reference is removed (the marker goes with it)', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    s().setInspectorMarker({ songId: id, markerId })
    s().removeTimelineMarkerRef(id, markerId, presetRef('preset-red'))
    expect(song().markers).toEqual([])
    expect(s().inspectorMarker).toBeNull()
  })

  it('closes when the song is removed, and resets on setShow', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    s().setInspectorMarker({ songId: id, markerId: markerAt(0).id })
    s().removeTimelineSong(id)
    expect(s().inspectorMarker).toBeNull()
    const id2 = s().addTimelineSong('Two', '/music/b.mp3')
    s().addTimelineMarkerFromDrop(id2, 5, [presetRef('preset-blue')])
    s().setInspectorMarker({ songId: id2, markerId: markerAt(0).id })
    s().setShow(testShow())
    expect(s().inspectorMarker).toBeNull()
  })

  it('is session-only, not an undoable editing command', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    s().setInspectorMarker({ songId: id, markerId })
    s().undo()
    // The undo reverts the marker placement (the last editing
    // command); the inspector target is session-only, so it survives
    // — the workspace closes the panel for a marker that is gone.
    expect(song().markers).toEqual([])
    expect(s().inspectorMarker).toEqual({ songId: id, markerId })
  })
})

describe('the timeline layer (session-only, playback actions)', () => {
  it('applyTimelineMarker records the fired marker and its fade', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    s().applyTimelineMarker(id, markerId, 800)
    expect(s().timelineLayer).toEqual({ songId: id, firedMarkerIds: [markerId], fadeMs: 800, lastFiredMarkerId: markerId })
  })

  it('re-firing a marker moves it to the end, so it wins again', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    s().addTimelineMarkerFromDrop(id, 9, [presetRef('preset-blue')])
    const [a, b] = song().markers.map((m) => m.id)
    s().applyTimelineMarker(id, a, 800)
    s().applyTimelineMarker(id, b, 500)
    s().applyTimelineMarker(id, a, 800)
    expect(s().timelineLayer.firedMarkerIds).toEqual([b, a])
    expect(s().timelineLayer.lastFiredMarkerId).toBe(a)
    expect(s().timelineLayer.fadeMs).toBe(800)
  })

  it('firing a marker for another song resets the layer to that song', () => {
    s().setShow(testShow())
    const id1 = s().addTimelineSong('One', '/music/a.mp3')
    const id2 = s().addTimelineSong('Two', '/music/b.mp3')
    s().addTimelineMarkerFromDrop(id1, 5, [presetRef('preset-red')])
    s().addTimelineMarkerFromDrop(id2, 5, [presetRef('preset-blue')])
    s().applyTimelineMarker(id1, songs()[0].markers[0].id, 800)
    s().applyTimelineMarker(id2, songs()[1].markers[0].id, 500)
    expect(s().timelineLayer).toEqual({ songId: id2, firedMarkerIds: [songs()[1].markers[0].id], fadeMs: 500, lastFiredMarkerId: songs()[1].markers[0].id })
  })

  it('clearTimelineLayer empties the layer', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    s().applyTimelineMarker(id, markerAt(0).id, 800)
    s().clearTimelineLayer()
    expect(s().timelineLayer).toEqual({ songId: null, firedMarkerIds: [], fadeMs: 0, lastFiredMarkerId: null })
  })

  it('rebuildTimelineLayer sets the fired set exactly (a seek backwards)', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    s().addTimelineMarkerFromDrop(id, 9, [presetRef('preset-blue')])
    const [a, b] = song().markers.map((m) => m.id)
    s().applyTimelineMarker(id, a, 800)
    s().applyTimelineMarker(id, b, 500)
    s().rebuildTimelineLayer(id, [a], 800)
    expect(s().timelineLayer).toEqual({ songId: id, firedMarkerIds: [a], fadeMs: 800, lastFiredMarkerId: a })
  })

  it('deleting a fired marker drops it from the layer and fades back over its fadeMs', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')], 800)
    s().addTimelineMarkerFromDrop(id, 9, [presetRef('preset-blue')], 500)
    const [a, b] = song().markers.map((m) => m.id)
    s().applyTimelineMarker(id, a, 800)
    s().applyTimelineMarker(id, b, 500)
    s().removeTimelineMarker(id, b)
    expect(s().timelineLayer.firedMarkerIds).toEqual([a])
    expect(s().timelineLayer.fadeMs).toBe(500)
    expect(s().timelineLayer.lastFiredMarkerId).toBe(a)
  })

  it('expireTimelineMarker drops a fired length-marker from the layer and fades back over its fadeMs', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')], 800)
    s().addTimelineMarkerFromDrop(id, 9, [presetRef('preset-blue')], 500)
    const [a, b] = song().markers.map((m) => m.id)
    s().applyTimelineMarker(id, a, 800)
    s().applyTimelineMarker(id, b, 500)
    s().expireTimelineMarker(id, a)
    expect(s().timelineLayer.firedMarkerIds).toEqual([b])
    expect(s().timelineLayer.fadeMs).toBe(800)
    expect(s().timelineLayer.lastFiredMarkerId).toBe(b)
  })

  it('expireTimelineMarker is a no-op for a marker that never fired', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')], 800)
    s().addTimelineMarkerFromDrop(id, 9, [presetRef('preset-blue')], 500)
    const [a, b] = song().markers.map((m) => m.id)
    s().applyTimelineMarker(id, a, 800)
    s().expireTimelineMarker(id, b)
    expect(s().timelineLayer.firedMarkerIds).toEqual([a])
    expect(s().timelineLayer.fadeMs).toBe(800)
  })

  it('setShow resets the layer', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    s().applyTimelineMarker(id, markerAt(0).id, 800)
    s().setShow(testShow())
    expect(s().timelineLayer.firedMarkerIds).toEqual([])
  })

  it('layer actions are playback actions, not undoable editing commands', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    const markerId = markerAt(0).id
    s().applyTimelineMarker(id, markerId, 800)
    s().undo()
    // The undo reverts the marker placement (the last editing
    // command), not the layer — the layer is session-only.
    expect(song().markers).toEqual([])
    expect(s().timelineLayer.firedMarkerIds).toEqual([markerId])
  })
})

describe('deleting a referenced item drops its reference (Jake, 2 Dec 2026)', () => {
  it('deletePreset drops the preset ref, and removes a marker left with none', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red'), presetRef('preset-blue')])
    s().addTimelineMarkerFromDrop(id, 9, [presetRef('preset-red')])
    s().deletePreset('preset-red')
    expect(song().markers).toHaveLength(1)
    expect(markerAt(0).refs).toEqual([presetRef('preset-blue')])
  })

  it('deleteSequence drops the sequence ref', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red'), { kind: 'sequence', sequenceId: 'seq1' }])
    s().deleteSequence('seq1')
    expect(markerAt(0).refs).toEqual([presetRef('preset-red')])
  })

  it('removeEffect drops the effect ref', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red'), { kind: 'effect', effectId: 'fx1' }])
    s().removeEffect('fx1')
    expect(markerAt(0).refs).toEqual([presetRef('preset-red')])
  })

  it('removeCueStep drops the step ref (if a cue is deleted from the cuelist, its marker drops away too)', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, stepRef(), 500)
    s().removeCueStep('list1', 's1')
    expect(song().markers).toEqual([])
  })

  it('removeCueList drops the step refs for its steps', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, stepRef(), 500)
    s().addTimelineMarkerFromDrop(id, 9, [presetRef('preset-blue')])
    s().removeCueList('list1')
    expect(song().markers).toHaveLength(1)
    expect(markerAt(0).refs).toEqual([presetRef('preset-blue')])
  })

  it('deleting a Live button drops its cue ref', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, cueRef(), 800)
    s().addTimelineMarkerFromDrop(id, 9, [presetRef('preset-blue')])
    s().setPageObjectSelection([{ type: 'cue', id: 'b1' }])
    s().deleteSelectedPageObjects()
    expect(song().markers).toHaveLength(1)
    expect(markerAt(0).refs).toEqual([presetRef('preset-blue')])
  })

  it('a fired marker removed by a source deletion drops out of the layer', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')], 800)
    const markerId = markerAt(0).id
    s().applyTimelineMarker(id, markerId, 800)
    s().deletePreset('preset-red')
    expect(song().markers).toEqual([])
    expect(s().timelineLayer.firedMarkerIds).toEqual([])
    expect(s().timelineLayer.fadeMs).toBe(800)
  })
})

describe('markers are not cues', () => {
  it('a marker contributes nothing to collectInlineCues', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, cueRef(), 800)
    s().addTimelineMarkerFromDrop(id, 9, [presetRef('preset-red')])
    expect(collectInlineCues(s().show, s().cueLists).map((c) => c.id)).toEqual(['cue-btn', 'cue-step'])
  })
})

describe('mode and lock gating', () => {
  it('starts in Edit mode and toggles to Playback', () => {
    s().setShow(testShow())
    expect(s().timelineMode).toBe('edit')
    s().setTimelineMode('playback')
    expect(s().timelineMode).toBe('playback')
    s().setTimelineMode('edit')
    expect(s().timelineMode).toBe('edit')
  })

  it('setShow resets the mode to Edit (session-only, never persisted)', () => {
    s().setShow(testShow())
    s().setTimelineMode('playback')
    s().setShow(testShow())
    expect(s().timelineMode).toBe('edit')
  })

  it('timeline edits are blocked while the app is locked', () => {
    s().setShow(testShow())
    s().lockApp()
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    // The lock wrapper swallows the call (the same as every other
    // guarded editing action): no id comes back and nothing is added.
    expect(id).toBeFalsy()
    expect(songs()).toEqual([])
    expect(s().unlockApp('')).toBe(true)
    expect(s().addTimelineSong('Song', '/music/a.mp3')).toBeTruthy()
    expect(songs()).toHaveLength(1)
  })
})

describe('one cue per marker (Jake, 2 Dec 2026)', () => {
  const stepCuePresets = () => s().cueLists[0].steps[0].cue.presetIds
  const buttonCuePresets = () => s().show?.livePages?.[0].controls[0].cue?.presetIds

  it('a cue drop at creation keeps only the cue reference', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [cueRef(), presetRef('preset-red')])
    expect(song().markers).toHaveLength(1)
    expect(markerAt(0).refs).toEqual([cueRef()])
  })

  it('a second cue drop replaces the marker\'s cue; the old cue is untouched', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, stepRef())
    const markerId = markerAt(0).id
    s().addToTimelineMarker(id, markerId, [cueRef()])
    expect(markerAt(0)).toMatchObject({ timeSec: 5 })
    expect(markerAt(0).refs).toEqual([cueRef()])
    expect(stepCuePresets()).toEqual(['preset-blue'])
    expect(buttonCuePresets()).toEqual(['preset-red'])
  })

  it('a cue drop onto a preset-only marker replaces all its refs', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red'), presetRef('preset-blue')])
    const markerId = markerAt(0).id
    s().addToTimelineMarker(id, markerId, [stepRef()])
    expect(markerAt(0).refs).toEqual([stepRef()])
  })

  it('a preset drop onto a cue marker lands in the cue; the marker refs are unchanged', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, stepRef())
    const markerId = markerAt(0).id
    s().addToTimelineMarker(id, markerId, [presetRef('preset-red')])
    expect(markerAt(0).refs).toEqual([stepRef()])
    expect(stepCuePresets()).toEqual(['preset-blue', 'preset-red'])
  })

  it('an effect drop onto a cue marker lands in the cue\'s effects', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, stepRef())
    const markerId = markerAt(0).id
    s().addToTimelineMarker(id, markerId, [{ kind: 'effect', effectId: 'fx1' }])
    expect(markerAt(0).refs).toEqual([stepRef()])
    expect(s().cueLists[0].steps[0].cue.effectIds).toEqual(['fx1'])
  })

  it('dropping an item the cue already holds changes nothing', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, stepRef())
    const markerId = markerAt(0).id
    const before = s().cueLists[0].steps[0].cue
    s().addToTimelineMarker(id, markerId, [presetRef('preset-blue')])
    expect(s().cueLists[0].steps[0].cue).toBe(before)
  })

  it('a multi-select preset drop still makes one marker holding them all', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red'), presetRef('preset-blue')])
    expect(song().markers).toHaveLength(1)
    expect(markerAt(0).refs).toEqual([presetRef('preset-red'), presetRef('preset-blue')])
  })
})

describe('resolveMarkerCue (Jake, 2 Dec 2026 — the marker inspector shows the cue, not its name)', () => {
  it('resolves a step-ref marker to the step\'s cue and its holder', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, stepRef())
    const resolved = resolveMarkerCue(markerAt(0), s().show, s().cueLists)
    expect(resolved?.cue.id).toBe('cue-step')
    expect(resolved?.holder).toEqual({ kind: 'step', listId: 'list1', stepId: 's1' })
  })

  it('resolves a button-cue marker to the button\'s cue and its holder', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, cueRef())
    const resolved = resolveMarkerCue(markerAt(0), s().show, s().cueLists)
    expect(resolved?.cue.id).toBe('cue-btn')
    expect(resolved?.holder).toEqual({ kind: 'button', pageId: 'page', controlId: 'b1' })
  })

  it('returns null for a preset-only marker', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, [presetRef('preset-red')])
    expect(resolveMarkerCue(markerAt(0), s().show, s().cueLists)).toBeNull()
  })

  it('returns null when the cue reference is dangling', () => {
    const show = testShow()
    show.livePages[0].controls[0].cue = undefined
    s().setShow(show)
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromRef(id, 5, cueRef())
    expect(resolveMarkerCue(markerAt(0), s().show, s().cueLists)).toBeNull()
  })
})

describe('marker migration: one cue per marker (Jake, 2 Dec 2026)', () => {
  const mixedShow = (refs: TimelineRef[]) => {
    const show = testShow()
    show.schemaVersion = 8
    show.timelines = [{ id: 'song1', name: 'Song', bpm: 113, markers: [{ id: 'm1', timeSec: 5, fadeMs: 1000, refs }] }]
    return show
  }

  it('moves standalone refs into the cue, preserving order, and keeps only the cue ref', () => {
    const migrated = migrateShow(mixedShow([presetRef('preset-red'), stepRef(), { kind: 'effect', effectId: 'fx1' }]), [])
    expect(migrated.timelines![0].markers[0].refs).toEqual([stepRef()])
    const stepCue = migrated.cueLists[0].steps[0].cue
    expect(stepCue.presetIds).toEqual(['preset-red', 'preset-blue'])
    expect(stepCue.effectIds).toEqual(['fx1'])
  })

  it('keeps only the first cue reference when a marker holds two; both cues are untouched', () => {
    const migrated = migrateShow(mixedShow([cueRef(), stepRef()]), [])
    expect(migrated.timelines![0].markers[0].refs).toEqual([cueRef()])
    expect(migrated.livePages[0].controls[0].cue?.presetIds).toEqual(['preset-red'])
    expect(migrated.cueLists[0].steps[0].cue.presetIds).toEqual(['preset-blue'])
  })

  it('leaves a clean single-cue marker and its cue untouched', () => {
    const migrated = migrateShow(mixedShow([stepRef()]), [])
    expect(migrated.timelines![0].markers[0].refs).toEqual([stepRef()])
    expect(migrated.cueLists[0].steps[0].cue.presetIds).toEqual(['preset-blue'])
  })

  it('leaves a preset-only marker untouched', () => {
    const migrated = migrateShow(mixedShow([presetRef('preset-red'), presetRef('preset-blue')]), [])
    expect(migrated.timelines![0].markers[0].refs).toEqual([presetRef('preset-red'), presetRef('preset-blue')])
  })
})

describe('palette→Live drop stores the preset once (Jake, 2 Dec 2026)', () => {
  const freshControl = () => {
    const controls = s().show?.livePages?.[0].controls ?? []
    return controls.find((c) => c.id !== 'b1' && c.id !== 'b2')!
  }

  it('a preset drop mints a cue and leaves the button\'s own lists empty', () => {
    s().setShow(testShow())
    s().dropOnLivePage({ presetIds: ['preset-red'], sequenceIds: [], effectIds: [] }, { kind: 'page', x: 0, y: 200 })
    expect(s().show?.livePages?.[0].controls).toHaveLength(3)
    const fresh = freshControl()
    expect(fresh.cue?.presetIds).toEqual(['preset-red'])
    expect(fresh.presetIds).toEqual([])
    expect(fresh.sequenceIds).toEqual([])
  })

  it('an effect drop still lands on the button\'s own lists, with no cue minted', () => {
    s().setShow(testShow())
    s().dropOnLivePage({ presetIds: [], sequenceIds: [], effectIds: ['fx1'] }, { kind: 'page', x: 0, y: 200 })
    const fresh = freshControl()
    expect(fresh.cue).toBeUndefined()
    expect(fresh.effectIds).toEqual(['fx1'])
  })

  it('a second preset dropped onto the button joins the cue; the button\'s own lists stay empty', () => {
    s().setShow(testShow())
    s().dropOnLivePage({ presetIds: ['preset-red'], sequenceIds: [], effectIds: [] }, { kind: 'page', x: 0, y: 200 })
    const freshId = freshControl().id
    s().dropOnLivePage({ presetIds: ['preset-blue'], sequenceIds: [], effectIds: [] }, { kind: 'cue', cueId: freshId })
    const after = s().show?.livePages?.[0].controls.find((c) => c.id === freshId)!
    expect(after.cue?.presetIds).toEqual(['preset-red', 'preset-blue'])
    expect(after.presetIds).toEqual([])
  })
})
