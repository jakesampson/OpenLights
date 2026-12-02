// Stuck-89% regression (Jake, 2 Dec 2026): after leaving the dimmer
// effect panel, the Design dimmer fader read 89% — a value Jake read as
// a leftover override from the effect session. The probe showed the
// 89% was the ACTIVE CUE's intensity (the fader averages the cue's
// values across the selected fixtures), not a leak: opening the editor,
// editing, and closing it (Cancel or Update) must not touch the manual
// overrides, the active presets, or the active cue at all — the only
// thing an editor session may change is the effect itself. Setting the
// Design dimmer to 0 must write plain 0 overrides (it has to, to mask
// the cue) with no other side effect, and Clear Overrides must return
// the fader to the cue's value.
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useShowStore } from '../src/renderer/src/stores/showStore'
import { migrateShow } from '../src/shared/migrations'
import type { EffectDef } from '../src/shared/types'

;(window as unknown as { electronAPI?: unknown }).electronAPI = { setChannels: vi.fn() }
vi.stubGlobal('cancelAnimationFrame', vi.fn())
vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))

const effect = (overrides: Partial<EffectDef> = {}): EffectDef => ({
  id: 'fx-dim',
  name: 'Dimmer Curve',
  fixtureIds: ['w1', 'd1'],
  attribute: 'intensity',
  kind: 'curve',
  waveform: 'sine',
  speed: 1,
  syncToBpm: false,
  size: 255,
  offset: 128,
  phaseSpread: 0,
  enabled: true,
  durationMs: 2000,
  timingMode: 'fixed',
  timeOffset: 0,
  ...overrides,
})

function setup() {
  const s = () => useShowStore.getState()
  s().setShow(migrateShow({
    fixtures: [
      { id: 'w1', name: 'W1', type: 'par', channelStart: 1, channels: 4 },
      { id: 'd1', name: 'D1', type: 'dimmer', channelStart: 5, channels: 1 },
    ],
    presets: [{ id: 'p-blue', name: 'Blue', category: 'color', fixtureValues: { w1: { red: 0, green: 0, blue: 255 } } }],
    effects: [effect()],
    livePages: [{
      id: 'page1', name: 'Page 1',
      controls: [{
        id: 'btn-blue', name: 'Blue', type: 'push', presetIds: [],
        cue: {
          id: 'cue-blue', name: 'Blue', presetIds: [],
          fixtureValues: { w1: { intensity: 255, red: 0, green: 0, blue: 255 }, d1: { intensity: 230 } },
          fadeMs: 500,
        },
        x: 100, y: 100, width: 120, height: 40,
      }],
    }],
    cueLists: [],
  } as never))
  // A live look, as in Jake's session: one manual override, one active
  // preset, and the Blue cue active (its intensity is what the Design
  // dimmer fader averages and shows).
  s().selectFixtures(['w1', 'd1'])
  s().updateSelectedFixtures({ red: 10 }, true)
  s().setActivePresets(['p-blue'])
  s().activateCue('cue-blue')
  return s
}

// The session-only look layers the Design fader reads: overrides, then
// active presets, then the active cue. The editor session must not move
// any of them.
const lookLayers = (s: ReturnType<typeof setup>) => ({
  manualOverrides: s().manualOverrides,
  activePresetIds: s().activePresetIds,
  activeCueRef: s().activeCueRef,
})

describe('effect editor session leaves the look alone', () => {
  beforeEach(() => { setup() })

  it('Cancel: closing the editor restores the effect and touches nothing else', () => {
    const s = setup()
    const before = lookLayers(s)
    expect(s().manualOverrides).toEqual({ w1: { red: 10 }, d1: { red: 10 } })
    expect(s().activeCueRef).toEqual({ kind: 'button', pageId: 'page1', controlId: 'btn-blue' })

    s().startEditingLiveEffect('fx-dim')
    s().updateEffect('fx-dim', { durationMs: 3000 })
    expect(s().effects.find((e) => e.id === 'fx-dim')?.durationMs).toBe(3000)
    s().cancelEditingLiveEffect()

    expect(s().editingEffectId).toBeNull()
    expect(s().editingLiveEffectId).toBeNull()
    expect(lookLayers(s)).toEqual(before)
    expect(s().effects.find((e) => e.id === 'fx-dim')?.durationMs).toBe(2000)
  })

  it('Update: closing the editor keeps the edit and touches nothing else', () => {
    const s = setup()
    const before = lookLayers(s)

    s().startEditingLiveEffect('fx-dim')
    s().updateEffect('fx-dim', { durationMs: 4000 })
    s().saveEditingLiveEffect()

    expect(s().editingEffectId).toBeNull()
    expect(s().editingLiveEffectId).toBeNull()
    expect(lookLayers(s)).toEqual(before)
    expect(s().effects.find((e) => e.id === 'fx-dim')?.durationMs).toBe(4000)
  })

  it('setting the Design dimmer to 0 writes plain 0 overrides over the cue', () => {
    const s = setup()
    // The cue holds 255/230 underneath; a 0 has to mask it, so it lands
    // as an override — and nothing else moves.
    s().updateSelectedFixtures({ intensity: 0 }, true)

    expect(s().manualOverrides).toEqual({ w1: { red: 10, intensity: 0 }, d1: { red: 10, intensity: 0 } })
    expect(s().activePresetIds).toEqual(['p-blue'])
    expect(s().activeCueRef).toEqual({ kind: 'button', pageId: 'page1', controlId: 'btn-blue' })

    // Clearing the overrides hands the fader straight back to the cue —
    // Clear reaches only overrides, never presets or the cue.
    s().clearManualOverrides()
    expect(s().manualOverrides).toEqual({})
    expect(s().activePresetIds).toEqual(['p-blue'])
    expect(s().activeCueRef).toEqual({ kind: 'button', pageId: 'page1', controlId: 'btn-blue' })
  })
})
