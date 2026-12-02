// Timeline v1 (Jake, 2 Dec 2026): song/marker store actions, the schema
// migration, marker firing through the same activation path a Live
// button press uses, and the Playback-mode / app-lock gating of the
// timeline actions.
import { describe, expect, it, vi } from 'vitest'
import { activeCueId, collectInlineCues, useShowStore } from '../src/renderer/src/stores/showStore'
import { migrateShow } from '../src/shared/migrations'
import { CURRENT_SCHEMA_VERSION } from '../src/shared/migrations'
import type { ShowDef, TimelineMarkerDef } from '../src/shared/types'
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
        { id: 'b1', name: 'Warm Welcome', type: 'push', cue: buttonCue, presetIds: [], x: 0, y: 0 }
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

describe('schema migration', () => {
  it('migrates a show without timelines to schema v7 with an empty list', () => {
    const old = testShow() as unknown as Record<string, unknown>
    delete old.timelines
    old.schemaVersion = 6
    const migrated = migrateShow(old as unknown as ShowDef, [])
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION)
    expect(migrated.timelines).toEqual([])
  })

  it('keeps an existing timeline list untouched', () => {
    const show = testShow()
    show.schemaVersion = 7
    show.timelines = [{ id: 'song1', name: 'O Come', bpm: 113, markers: [] }]
    expect(migrateShow(show, []).timelines).toHaveLength(1)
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

  it('removing a song removes its markers and clears a timeline active cue', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, { presetIds: ['preset-red'], sequenceIds: [], effectIds: [] })
    const markerId = markerAt(0).id
    s().activateCue(markerAt(0).cue.id)
    expect(s().activeCueRef).toEqual({ kind: 'timeline', songId: id, markerId })
    s().removeTimelineSong(id)
    expect(songs()).toEqual([])
    expect(s().activeCueRef).toBeNull()
  })

  it('ignores unknown songs', () => {
    s().setShow(testShow())
    s().updateTimelineSong('nope', { bpm: 100 })
    s().removeTimelineSong('nope')
    expect(songs()).toEqual([])
  })
})

describe('addTimelineMarkerFromDrop', () => {
  it('makes one marker holding all the dropped presets, named after them', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    const markerId = s().addTimelineMarkerFromDrop(id, 10.5, {
      presetIds: ['preset-red', 'preset-blue'], sequenceIds: [], effectIds: [],
      presetNames: { 'preset-red': 'Red', 'preset-blue': 'Blue' }
    })
    expect(markerId).toBeTruthy()
    expect(song().markers).toHaveLength(1)
    expect(markerAt(0)).toMatchObject({ id: markerId, timeSec: 10.5 })
    expect(markerAt(0).cue.presetIds).toEqual(['preset-red', 'preset-blue'])
    expect(markerAt(0).cue.name).toBe('2 presets')
  })

  it('names a single-preset drop after the preset', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 3, {
      presetIds: ['preset-red'], sequenceIds: [], effectIds: [],
      presetNames: { 'preset-red': 'Red' }
    })
    expect(markerAt(0).cue.name).toBe('Red')
  })

  it('keeps markers sorted by time', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 20, { presetIds: ['preset-red'], sequenceIds: [], effectIds: [] })
    s().addTimelineMarkerFromDrop(id, 5, { presetIds: ['preset-blue'], sequenceIds: [], effectIds: [] })
    expect(song().markers.map((m) => m.timeSec)).toEqual([5, 20])
  })

  it('drops nothing for an NDI-only payload, but an effects-only payload makes a marker holding the effect (Jake, 2 Dec 2026 — Timeline/Cue v2: a cue can hold effects)', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    expect(s().addTimelineMarkerFromDrop(id, 5, { presetIds: [], sequenceIds: [], effectIds: [], ndiAmbience: true })).toBeNull()
    expect(song().markers).toEqual([])
    const markerId = s().addTimelineMarkerFromDrop(id, 5, { presetIds: [], sequenceIds: [], effectIds: ['fx1'] })
    expect(markerId).toBeTruthy()
    expect(markerAt(0).cue.effectIds).toEqual(['fx1'])
    expect(markerAt(0).cue.presetIds).toEqual([])
  })

  it('carries the effect too when a mixed payload holds one (Jake, 2 Dec 2026 — Timeline/Cue v2)', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    const markerId = s().addTimelineMarkerFromDrop(id, 5, { presetIds: ['preset-red'], sequenceIds: [], effectIds: ['fx1'] })
    expect(markerId).toBeTruthy()
    expect(markerAt(0).cue.presetIds).toEqual(['preset-red'])
    expect(markerAt(0).cue.effectIds).toEqual(['fx1'])
  })
})

describe('addTimelineMarkerFromCue', () => {
  it('copies a Live button cue into a marker, with a fresh id', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    const markerId = s().addTimelineMarkerFromCue(id, 8, 'cue-btn')
    expect(markerId).toBeTruthy()
    const cue = markerAt(0).cue
    expect(cue.name).toBe('Warm Welcome')
    expect(cue.presetIds).toEqual(['preset-red'])
    expect(cue.fadeMs).toBe(800)
    expect(cue.id).not.toBe('cue-btn')
    // The copy is deep: editing it must not touch the button's cue.
    cue.presetIds.push('preset-blue')
    expect(s().show?.livePages?.[0].controls[0].cue?.presetIds).toEqual(['preset-red'])
  })

  it('copies a cuelist step cue the same way', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    expect(s().addTimelineMarkerFromCue(id, 8, 'cue-step')).toBeTruthy()
    expect(markerAt(0).cue.name).toBe('001 New Cue')
  })

  it('returns null for an unknown cue id', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    expect(s().addTimelineMarkerFromCue(id, 8, 'nope')).toBeNull()
    expect(song().markers).toEqual([])
  })
})

describe('addToTimelineMarker / updateTimelineMarker / removeTimelineMarker', () => {
  it('adds presets to an existing marker, deduped', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, { presetIds: ['preset-red'], sequenceIds: [], effectIds: [] })
    const markerId = markerAt(0).id
    s().addToTimelineMarker(id, markerId, { presetIds: ['preset-blue', 'preset-red'], sequenceIds: ['seq1'], effectIds: [] })
    expect(markerAt(0).cue.presetIds).toEqual(['preset-red', 'preset-blue'])
    expect(markerAt(0).cue.sequenceIds).toEqual(['seq1'])
  })

  it('adds the effect to an existing marker for an effects-only payload (Jake, 2 Dec 2026 — Timeline/Cue v2: a cue can hold effects)', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, { presetIds: ['preset-red'], sequenceIds: [], effectIds: [] })
    s().addToTimelineMarker(id, markerAt(0).id, { presetIds: [], sequenceIds: [], effectIds: ['fx1'] })
    expect(markerAt(0).cue.presetIds).toEqual(['preset-red'])
    expect(markerAt(0).cue.effectIds).toEqual(['fx1'])
  })

  it('moving a marker re-sorts the list', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, { presetIds: ['preset-red'], sequenceIds: [], effectIds: [] })
    s().addTimelineMarkerFromDrop(id, 20, { presetIds: ['preset-blue'], sequenceIds: [], effectIds: [] })
    const firstId = markerAt(0).id
    s().updateTimelineMarker(id, firstId, { timeSec: 30 })
    expect(song().markers.map((m) => m.timeSec)).toEqual([20, 30])
  })

  it('deleting a marker deletes its cue (kaboooom) and clears the active ref', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, { presetIds: ['preset-red'], sequenceIds: [], effectIds: [] })
    const marker = markerAt(0)
    s().activateCue(marker.cue.id)
    expect(collectInlineCues(s().show, s().cueLists).some((c) => c.id === marker.cue.id)).toBe(true)
    s().removeTimelineMarker(id, marker.id)
    expect(song().markers).toEqual([])
    expect(collectInlineCues(s().show, s().cueLists).some((c) => c.id === marker.cue.id)).toBe(false)
    expect(s().activeCueRef).toBeNull()
  })
})

describe('firing a timeline marker', () => {
  it('activates through the same path as a Live button press', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, { presetIds: ['preset-red'], sequenceIds: [], effectIds: [] })
    const marker = markerAt(0)
    s().activateCue(marker.cue.id)
    expect(s().activeCueRef).toEqual({ kind: 'timeline', songId: id, markerId: marker.id })
    expect(activeCueId(s())).toBe(marker.cue.id)
    // The cue's own fadeMs is the transition (not the list fade).
    expect(marker.cue.fadeMs).toBe(1000)
    s().deactivateCue()
    expect(s().activeCueRef).toBeNull()
  })

  it('the marker cue resolves through findInlineCue, like buttons and steps', () => {
    s().setShow(testShow())
    const id = s().addTimelineSong('Song', '/music/a.mp3')
    s().addTimelineMarkerFromDrop(id, 5, { presetIds: ['preset-red'], sequenceIds: [], effectIds: [] })
    const cue = markerAt(0).cue
    expect(collectInlineCues(s().show, s().cueLists).map((c) => c.id)).toContain(cue.id)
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
