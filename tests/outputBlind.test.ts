import { beforeEach, describe, expect, it, vi } from 'vitest'

const setChannels = vi.fn()
;(globalThis as any).window = { location: { search: '' }, electronAPI: { setChannels } }
;(globalThis as any).performance = { now: () => 0 }
;(globalThis as any).requestAnimationFrame = vi.fn(() => 1)
;(globalThis as any).cancelAnimationFrame = vi.fn()

import { configureTimelineOutput, getLastOutputChannels, sendImmediate, setBlindOutput, setFreezeOutput, setTimelineClock } from '../src/renderer/src/lib/output'

describe('blind output', () => {
  beforeEach(() => { setBlindOutput(false); setChannels.mockClear(); sendImmediate({ 1: 10 }); setChannels.mockClear() })

  it('holds edits away from DMX and commits the current look on exit', () => {
    setBlindOutput(true)
    setChannels.mockClear()
    sendImmediate({ 1: 200 })
    expect(setChannels.mock.calls.at(-1)?.[0][1]).toBe(10)
    setBlindOutput(false)
    expect(setChannels.mock.calls.at(-1)?.[0][1]).toBe(200)
  })

  it('keeps the Preview following edits while DMX is held', () => {
    setBlindOutput(true)
    sendImmediate({ 1: 200 })
    expect(setChannels.mock.calls.at(-1)?.[0][1]).toBe(10)
    expect(getLastOutputChannels()[0]).toBe(200)
    setBlindOutput(false)
    expect(getLastOutputChannels()[0]).toBe(200)
  })

  it('freeze still holds the Preview with the rig', () => {
    setFreezeOutput(true)
    sendImmediate({ 1: 200 })
    expect(getLastOutputChannels()[0]).toBe(10)
    setFreezeOutput(false, 0)
  })

  it('fades a timeline layer out to the live look, not the held frame', () => {
    let clock = 0
    const frames: Array<(now: number) => void> = []
    ;(globalThis as any).performance = { now: () => clock }
    ;(globalThis as any).requestAnimationFrame = vi.fn((cb: (now: number) => void) => { frames.push(cb); return frames.length })
    setBlindOutput(true)
    sendImmediate({ 1: 200 })
    configureTimelineOutput({ 1: 255 }, 0)
    expect(getLastOutputChannels()[0]).toBe(255)
    configureTimelineOutput({}, 100)
    clock = 50
    frames.shift()!(clock)
    expect(getLastOutputChannels()[0]).toBeGreaterThanOrEqual(200)
    clock = 100
    while (frames.length) frames.shift()!(clock)
    expect(getLastOutputChannels()[0]).toBe(200)
    ;(globalThis as any).performance = { now: () => 0 }
    ;(globalThis as any).requestAnimationFrame = vi.fn(() => 1)
  })

  it('uses the song clock for a late fade and holds it during pause', () => {
    let songTime = 10.5
    const frames: Array<(now: number) => void> = []
    ;(globalThis as any).requestAnimationFrame = vi.fn((cb: (now: number) => void) => { frames.push(cb); return frames.length })
    setTimelineClock(() => songTime)
    configureTimelineOutput({}, 0)
    sendImmediate({ 1: 0 })
    configureTimelineOutput({ 1: 200 }, 1000, 10)
    expect(getLastOutputChannels()[0]).toBe(100)
    frames.shift()!(5000)
    expect(getLastOutputChannels()[0]).toBe(100)
    songTime = 11
    frames.shift()!(6000)
    expect(getLastOutputChannels()[0]).toBe(200)
    configureTimelineOutput({}, 0)
    setTimelineClock(null)
    ;(globalThis as any).requestAnimationFrame = vi.fn(() => 1)
  })
})
