// @vitest-environment jsdom
// Reverse cell order (Jake, 1 Dec 2026): a multipart fixture hung upside
// down outputs its cells in reverse, so a left-to-right chase runs left
// to right on the physical rig too. The reversal lives in ONE place —
// fixtureChannelMap — so every writer (cues, presets, live pads,
// overrides, all four effect runtimes, fans, NDI Ambience) resolves
// attribute → channel through it, and the Preview reads the sent frame
// back through the same map, so the screen shows the logical values
// unchanged. These tests assert the observable: the physical channels
// swap, the Preview read-back does not.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import React from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { fixtureBeams, fixtureChannelMap } from '../src/shared/fixtureProfiles'
import { computeCueChannels } from '../src/renderer/src/lib/automationRuntime'
import { previewFixtureValues } from '../src/renderer/src/lib/previewOutput'
import { frameBrightness } from '../src/renderer/src/lib/output'
import { computeEffectPatch } from '../src/renderer/src/lib/effects'
import { evaluateFan } from '../src/renderer/src/lib/fanning'
import { migrateShow } from '../src/shared/migrations'
import { PreviewEditPanel } from '../src/renderer/src/components/PreviewEditPanel'
import { useShowStore } from '../src/renderer/src/stores/showStore'
import type { EffectDef, FanDef, FixtureDef } from '../src/shared/types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
;(window as unknown as { electronAPI: unknown }).electronAPI = { setChannels: vi.fn() }

const pb1 = (reverseCellOrder?: boolean): FixtureDef => ({
  id: 'pb1', name: 'PB1', type: 'par', profileId: 'pan-4x1x30-17ch',
  channelStart: 1, channels: 17, universe: 1,
  previewPosition: { x: 400, y: 300 },
  ...(reverseCellOrder === undefined ? {} : { reverseCellOrder }),
})

const par = (): FixtureDef => ({
  id: 'par1', name: 'Par 1', type: 'par', profileId: 'par-rgb',
  channelStart: 18, channels: 4, universe: 1,
  previewPosition: { x: 100, y: 300 },
})

function scanner(fixtureIds: string[]): EffectDef {
  return {
    id: 'kitt', name: 'K.I.T.T.', fixtureIds, attribute: 'color',
    waveform: 'sine', speed: 1, syncToBpm: false, size: 255, offset: 128,
    phaseSpread: 0, enabled: true, kind: 'pattern', pattern: 'scanner',
    samples: [{ id: 'bg', color: '#000000' }, { id: 'fg', color: '#ff0000' }],
    durationMs: 1000, timingMode: 'fixed', length: 1, overshoot: 0,
  }
}

/** First time (seconds) each PB1 red channel peaks over two 1 s cycles. */
function redPeakTimes(fixture: FixtureDef): Record<number, number> {
  const effect = scanner(['pb1'])
  const peaks: Record<number, { value: number; time: number }> = {}
  for (let step = 0; step <= 100; step++) {
    const t = step * 0.02
    const patch = computeEffectPatch([fixture], [effect], t, 120)
    for (const channel of [1, 4, 7, 10]) {
      const value = patch[channel] ?? 0
      if (value > (peaks[channel]?.value ?? -1)) peaks[channel] = { value, time: t }
    }
  }
  return Object.fromEntries(Object.entries(peaks).map(([ch, p]) => [ch, p.time]))
}

describe('reverseCellOrder — channel map', () => {
  it('leaves the map untouched when the flag is absent', () => {
    const map = fixtureChannelMap(pb1())
    expect(map.red).toBe(0)
    expect(map.red2).toBe(3)
    expect(map.red3).toBe(6)
    expect(map.red4).toBe(9)
    expect(map.intensity).toBe(12)
    expect(map.strobe).toBe(13)
  })

  it('swaps each beam colour end to end when the flag is on, and leaves whole-fixture channels alone', () => {
    const map = fixtureChannelMap(pb1(true))
    expect(map.red).toBe(9)
    expect(map.red2).toBe(6)
    expect(map.red3).toBe(3)
    expect(map.red4).toBe(0)
    expect(map.green).toBe(10)
    expect(map.green4).toBe(1)
    expect(map.blue).toBe(11)
    expect(map.blue4).toBe(2)
    expect(map.intensity).toBe(12)
    expect(map.strobe).toBe(13)
  })

  it('is a no-op for a single-beam fixture', () => {
    const plain = fixtureChannelMap(par())
    expect(fixtureChannelMap({ ...par(), reverseCellOrder: true })).toEqual(plain)
    expect(fixtureBeams(par()).length).toBe(0)
    expect(fixtureBeams(pb1()).length).toBe(4)
  })
})

describe('reverseCellOrder — cues and the Preview', () => {
  it('writes a cue colour to the mirrored physical channel', () => {
    const cue = { id: 'c', name: 'C', fadeMs: 0, fixtureValues: { pb1: { red: 255 } } }
    const normal = computeCueChannels([pb1()], cue, 255, true)
    expect(normal[1]).toBe(255)
    expect(normal[10]).toBe(0)
    const reversed = computeCueChannels([pb1(true)], cue, 255, true)
    expect(reversed[10]).toBe(255)
    expect(reversed[1]).toBe(0)
  })

  it('leaves the dimmer (a whole-fixture channel) where it is', () => {
    const cue = { id: 'c', name: 'C', fadeMs: 0, fixtureValues: { pb1: { intensity: 255 } } }
    expect(computeCueChannels([pb1(true)], cue, 255, true)[13]).toBe(255)
  })

  it('the Preview reads the sent frame back to the same logical values', () => {
    const cue = { id: 'c', name: 'C', fadeMs: 0, fixtureValues: { pb1: { red: 255, intensity: 255 } } }
    const toFrame = (patch: Record<number, number>) => {
      const frame = new Array(512).fill(0)
      for (const [ch, v] of Object.entries(patch)) frame[Number(ch) - 1] = v
      return frame
    }
    const normal = previewFixtureValues(pb1(), toFrame(computeCueChannels([pb1()], cue, 255, true)))
    const reversed = previewFixtureValues(pb1(true), toFrame(computeCueChannels([pb1(true)], cue, 255, true)))
    expect(reversed).toEqual(normal)
    expect(reversed.red).toBe(255)
    expect(frameBrightness(computeCueChannels([pb1(true)], cue, 255, true), pb1(true))).toBe(255)
  })
})

describe('reverseCellOrder — effects and fans', () => {
  it('a chase across the cells runs in reverse order on the physical channels', () => {
    const normal = redPeakTimes(pb1())
    expect(normal[1]).toBeLessThan(normal[4])
    expect(normal[4]).toBeLessThan(normal[7])
    expect(normal[7]).toBeLessThan(normal[10])
    const reversed = redPeakTimes(pb1(true))
    expect(reversed[10]).toBeLessThan(reversed[7])
    expect(reversed[7]).toBeLessThan(reversed[4])
    expect(reversed[4]).toBeLessThan(reversed[1])
  })

  it('at t=0 the scanner eye is on the mirrored cell', () => {
    const normal = computeEffectPatch([pb1()], [scanner(['pb1'])], 0, 120)
    expect(normal[1]).toBeGreaterThan(0)
    expect(normal[10] ?? 0).toBe(0)
    const reversed = computeEffectPatch([pb1(true)], [scanner(['pb1'])], 0, 120)
    expect(reversed[10]).toBeGreaterThan(0)
    expect(reversed[1] ?? 0).toBe(0)
    // …while the Preview still shows the eye on logical cell 1.
    const frame = new Array(512).fill(0)
    for (const [ch, v] of Object.entries(reversed)) frame[Number(ch) - 1] = v
    expect(previewFixtureValues(pb1(true), frame).red).toBeGreaterThan(0)
  })

  it('a colour fan spread across the beams lands mirrored on the rig', () => {
    const fan: FanDef = {
      id: 'fan', attribute: 'color', fixtureIds: ['pb1'], mode: 'linear', order: 'selection',
      start: 0, end: 255, startColor: '#ff0000', endColor: '#0000ff',
      beams: ['cell-1', 'cell-2', 'cell-3', 'cell-4'].map((beamId) => ({ fixtureId: 'pb1', beamId })),
    }
    const values = evaluateFan([pb1()], fan)
    // The fan itself assigns by logical beam: beam 1 is red, beam 4 is blue.
    expect(values.pb1.red).toBe(255)
    expect(values.pb1.blue4).toBe(255)
    const cue = { id: 'c', name: 'C', fadeMs: 0, fixtureValues: values }
    const normal = computeCueChannels([pb1()], cue, 255, true)
    expect(normal[1]).toBe(255)
    expect(normal[12]).toBe(255)
    const reversed = computeCueChannels([pb1(true)], cue, 255, true)
    // Beam 1's red reaches physical cell 4's red channel; beam 4's blue
    // reaches physical cell 1's blue channel.
    expect(reversed[10]).toBe(255)
    expect(reversed[3]).toBe(255)
  })
})

describe('reverseCellOrder — migration', () => {
  it('an existing show without the flag loads with it absent and the normal map', () => {
    const show = migrateShow({
      fixtures: [{ id: 'pb1', name: 'PB1', type: 'par', profileId: 'pan-4x1x30-17ch', channelStart: 1, channels: 17 }],
    })
    expect(show.fixtures[0].reverseCellOrder).toBeUndefined()
    expect(fixtureChannelMap(show.fixtures[0]).red).toBe(0)
  })

  it('the flag survives a migration round trip', () => {
    const show = migrateShow({
      fixtures: [{ id: 'pb1', name: 'PB1', type: 'par', profileId: 'pan-4x1x30-17ch', channelStart: 1, channels: 17, reverseCellOrder: true }],
    })
    expect(show.fixtures[0].reverseCellOrder).toBe(true)
    expect(migrateShow(JSON.parse(JSON.stringify(show))).fixtures[0].reverseCellOrder).toBe(true)
    expect(fixtureChannelMap(show.fixtures[0]).red).toBe(9)
  })
})

describe('reverseCellOrder — fixture edit screen', () => {
  let container: HTMLDivElement | undefined
  let root: Root | undefined

  function renderPanel() {
    const el = document.createElement('div')
    document.body.appendChild(el)
    container = el
    root = createRoot(el)
    act(() => { root.render(React.createElement(PreviewEditPanel)) })
    return el
  }

  function setupShow(fixtures: FixtureDef[], selected: string[]) {
    const state = useShowStore.getState()
    state.setShow(migrateShow({ fixtures, fixtureGroups: [] }))
    state.setPreviewEditing(true)
    state.selectFixtures(selected)
  }

  beforeEach(() => {
    Element.prototype.setPointerCapture = () => {}
    Element.prototype.releasePointerCapture = () => {}
  })

  afterEach(() => {
    act(() => { root?.unmount() })
    container?.remove()
    root = undefined
    container = undefined
  })

  it('shows the toggle for a multi-beam fixture and not for a single-beam one', () => {
    setupShow([pb1(), par()], ['pb1'])
    const el = renderPanel()
    expect([...el.querySelectorAll('label')].some((label) => label.textContent === 'Reverse cell order')).toBe(true)
    act(() => { root?.unmount() })
    container?.remove()
    setupShow([pb1(), par()], ['par1'])
    const el2 = renderPanel()
    expect([...el2.querySelectorAll('label')].some((label) => label.textContent === 'Reverse cell order')).toBe(false)
  })

  it('ticking it stores the flag on the multi-beam fixture only', () => {
    setupShow([pb1(), par()], ['pb1', 'par1'])
    const el = renderPanel()
    const label = [...el.querySelectorAll('label')].find((item) => item.textContent === 'Reverse cell order')
    const checkbox = label?.querySelector('input[type="checkbox"]') as HTMLInputElement | undefined
    expect(checkbox).toBeDefined()
    act(() => {
      checkbox!.click()
    })
    const state = useShowStore.getState()
    expect(state.show?.fixtures.find((f) => f.id === 'pb1')?.reverseCellOrder).toBe(true)
    expect(state.show?.fixtures.find((f) => f.id === 'par1')?.reverseCellOrder).toBeUndefined()
  })
})
