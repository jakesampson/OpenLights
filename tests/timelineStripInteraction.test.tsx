// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import React from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { TimelineStrip } from '../src/renderer/src/components/TimelineStrip'
import { defaultShow, useShowStore } from '../src/renderer/src/stores/showStore'
import type { TimelineMarkerDef } from '../src/shared/types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement
let root: Root

const marker = (id: string, timeSec: number, endSec?: number): TimelineMarkerDef => ({
  id, timeSec, endSec, refs: [{ kind: 'preset', presetId: id }]
})

function renderTimeline(markers: TimelineMarkerDef[]) {
  useShowStore.getState().setShow({
    ...defaultShow,
    presets: markers.map((item) => ({ id: item.id, name: item.id, category: 'color', fixtureValues: {} })),
    timelines: [{ id: 'song', name: 'Song', bpm: 120, durationSec: 100, markers }]
  })
  useShowStore.getState().setTimelineMode('edit')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => { root.render(<TimelineStrip />) })
}

function renderSongList() {
  useShowStore.getState().setShow({
    ...defaultShow,
    timelines: ['first', 'second', 'third'].map((id) => ({ id, name: id, bpm: 120, durationSec: 100, markers: [] }))
  })
  useShowStore.getState().setTimelineMode('edit')
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => { root.render(<TimelineStrip />) })
}

function pointer(element: Element, type: string, clientX: number) {
  act(() => { element.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX })) })
}

function dispatchDrag(element: Element, type: string, dataTransfer: DataTransfer) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  act(() => { element.dispatchEvent(event) })
}

function clickMarker(id: string, shiftKey = false) {
  const node = element(id)
  act(() => {
    node.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, shiftKey }))
    node.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, shiftKey }))
    node.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }))
  })
}

function shortcut(key: string) {
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ctrlKey: true })) })
}

function element(id: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(`[data-marker="${id}"]`)
  if (!found) throw new Error(`Missing marker ${id}`)
  return found
}

function stored(id: string) {
  return useShowStore.getState().show!.timelines![0].markers.find((item) => item.id === id)!
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const width = this.dataset.testid === 'timeline-waveform' ? 1000 : this.dataset.pointMarkerBody ? 100 : 0
    return { x: 0, y: 0, left: 0, top: 0, right: width, bottom: 100, width, height: 100, toJSON: () => ({}) }
  })
})

afterEach(() => {
  if (root) act(() => { root.unmount() })
  container?.remove()
  vi.restoreAllMocks()
})

describe('timeline marker layout and dragging', () => {
  it('reorders songs in the Tracks panel by drag and drop', () => {
    renderSongList()
    const rows = [...container.querySelectorAll<HTMLElement>('[data-song-id]')]
    expect(rows.map((row) => row.dataset.songId)).toEqual(['first', 'second', 'third'])
    expect(rows[0].draggable).toBe(true)

    const transfer = {
      effectAllowed: 'all',
      dropEffect: 'none',
      values: new Map<string, string>(),
      setData(type: string, value: string) { this.values.set(type, value) },
      getData(type: string) { return this.values.get(type) ?? '' }
    } as unknown as DataTransfer
    dispatchDrag(rows[0], 'dragstart', transfer)
    dispatchDrag(rows[2], 'dragover', transfer)
    dispatchDrag(rows[2], 'drop', transfer)

    expect(useShowStore.getState().show!.timelines!.map((item) => item.id)).toEqual(['second', 'third', 'first'])
    expect([...container.querySelectorAll<HTMLElement>('[data-song-id]')].map((row) => row.dataset.songId)).toEqual(['second', 'third', 'first'])
    act(() => { useShowStore.getState().undo() })
    expect(useShowStore.getState().show!.timelines!.map((item) => item.id)).toEqual(['first', 'second', 'third'])
    act(() => { useShowStore.getState().setTimelineMode('playback') })
    expect(container.querySelector<HTMLElement>('[data-song-id]')!.draggable).toBe(false)
  })

  it('stacks overlapping rendered labels and spans and makes extra rows scrollable', () => {
    renderTimeline([marker('point', 10), marker('span', 15, 25), marker('inside', 18, 19), marker('later', 25, 30)])
    expect(element('point').style.top).toBe('1px')
    expect(element('span').style.top).toBe('25px')
    expect(element('inside').style.top).toBe('49px')
    expect(element('later').style.top).toBe('1px')
    expect(container.querySelector<HTMLElement>('[data-testid="timeline-waveform"]')!.style.minHeight).toBe('72px')
  })

  describe('timeline audio transport', () => {
    it('reconciles crossings at pause and resumes at the exact audio position', async () => {
      let finishPlay!: () => void
      const play = vi.spyOn(HTMLMediaElement.prototype, 'play')
        .mockResolvedValue()
        .mockResolvedValueOnce()
        .mockImplementationOnce(() => new Promise<void>((resolve) => { finishPlay = resolve }))
      vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
      vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
      const api = window.electronAPI
      Object.defineProperty(window, 'electronAPI', { configurable: true, value: { ...api, loadAudio: vi.fn().mockResolvedValue({ success: true, dataUrl: 'data:audio/wav;base64,AA==' }) } })
      try {
        useShowStore.getState().setShow({
          ...defaultShow,
          presets: [{ id: 'cue', name: 'Cue', category: 'color', fixtureValues: {} }, { id: 'short', name: 'Short', category: 'color', fixtureValues: {} }],
          timelines: [{ id: 'song', name: 'Song', audioPath: 'song.wav', bpm: 120, durationSec: 100, markers: [marker('short', 1, 1.1), marker('cue', 2)] }]
        })
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => { root.render(<TimelineStrip />) })
        await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Play Song"]')!.click() })
        const audio = container.querySelector('audio')!
        act(() => { audio.currentTime = 2.45 })
        await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Pause Song"]')!.click() })
        expect(useShowStore.getState().timelineLayer.firedMarkerIds).toEqual(['cue'])
        expect(container.querySelector('[role="alert"]')?.textContent).toContain('short cue')
        expect(audio.currentTime).toBe(2.45)
        await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Play Song"]')!.click() })
        expect(audio.currentTime).toBe(2.45)
        expect(play).toHaveBeenCalledTimes(2)
        await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Stop Song"]')!.click() })
        await act(async () => { finishPlay() })
        expect(container.querySelector('[aria-label="Play Song"]')).toBeTruthy()
        expect(useShowStore.getState().timelineLayer.firedMarkerIds).toEqual([])
        clickMarker('cue')
        expect(audio.currentTime).toBe(2)
        expect(useShowStore.getState().timelineLayer.firedMarkerIds).toEqual(['cue'])
      } finally {
        Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
      }
    })

    it('waits for the selected song audio before playing a different track', async () => {
      const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
      vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
      vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
      let finish!: (value: { success: boolean; dataUrl: string }) => void
      const loadAudio = vi.fn((path: string) => path === 'a.wav'
        ? Promise.resolve({ success: true, dataUrl: 'data:audio/wav;base64,AA==' })
        : new Promise<{ success: boolean; dataUrl: string }>((resolve) => { finish = resolve }))
      const api = window.electronAPI
      Object.defineProperty(window, 'electronAPI', { configurable: true, value: { ...api, loadAudio } })
      try {
        useShowStore.getState().setShow({
          ...defaultShow,
          timelines: [
            { id: 'a', name: 'A', audioPath: 'a.wav', bpm: 120, durationSec: 100, markers: [] },
            { id: 'b', name: 'B', audioPath: 'b.wav', bpm: 120, durationSec: 100, markers: [] }
          ]
        })
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => { root.render(<TimelineStrip />) })
        await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Play B"]')!.click() })
        expect(play).not.toHaveBeenCalled()
        expect(container.querySelector('audio')!.getAttribute('src')).not.toBe('data:audio/wav;base64,AA==')
        await act(async () => { finish({ success: true, dataUrl: 'data:audio/wav;base64,AQ==' }) })
        expect(container.querySelector('audio')!.getAttribute('src')).toBe('data:audio/wav;base64,AQ==')
        expect(play).toHaveBeenCalledTimes(1)
      } finally {
        Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
      }
    })

    it('auto-plays the next track only when the current track is configured', async () => {
      const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
      vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
      vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
      vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
      const api = window.electronAPI
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: { ...api, loadAudio: vi.fn().mockResolvedValue({ success: true, dataUrl: 'data:audio/wav;base64,AA==' }) }
      })
      try {
        useShowStore.getState().setShow({
          ...defaultShow,
          timelines: [
            { id: 'first', name: 'First', audioPath: 'first.wav', bpm: 120, durationSec: 100, markers: [] },
            { id: 'second', name: 'Second', audioPath: 'second.wav', bpm: 120, durationSec: 100, markers: [] },
            { id: 'third', name: 'Third', audioPath: 'third.wav', bpm: 120, durationSec: 100, markers: [] }
          ]
        })
        container = document.createElement('div')
        document.body.appendChild(container)
        root = createRoot(container)
        await act(async () => { root.render(<TimelineStrip />) })
        await act(async () => { container.querySelector<HTMLInputElement>('[aria-label="Auto-play next after First"]')!.click() })
        expect(useShowStore.getState().show!.timelines!.find((item) => item.id === 'first')?.autoPlayNext).toBe(true)
        expect(container.querySelector<HTMLInputElement>('[aria-label="Auto-play next after Second"]')!.checked).toBe(false)
        await act(async () => { container.querySelector<HTMLButtonElement>('[aria-label="Play First"]')!.click() })
        expect(play).toHaveBeenCalledTimes(1)

        await act(async () => {
          container.querySelector('audio')!.dispatchEvent(new Event('ended', { bubbles: true }))
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
        expect(container.querySelector('[aria-label="Pause Second"]')).toBeTruthy()
        expect(play).toHaveBeenCalledTimes(2)

        await act(async () => {
          container.querySelector('audio')!.dispatchEvent(new Event('ended', { bubbles: true }))
          await new Promise((resolve) => setTimeout(resolve, 0))
        })
        expect(container.querySelector('[aria-label="Play Second"]')).toBeTruthy()
        expect(play).toHaveBeenCalledTimes(2)
      } finally {
        Object.defineProperty(window, 'electronAPI', { configurable: true, value: api })
      }
    })
  })

  it('moves a whole span in the preview and stored show, clamping it to the song', () => {
    renderTimeline([marker('span', 10, 20)])
    const block = element('span')
    pointer(block, 'pointerdown', 150)
    pointer(block, 'pointermove', 200)
    expect(block.style.left).toBe('15%')
    expect(block.style.width).toBe('10%')
    pointer(block, 'pointerup', 200)
    expect(stored('span')).toMatchObject({ timeSec: 15, endSec: 25 })

    pointer(block, 'pointerdown', 200)
    pointer(block, 'pointermove', 1200)
    expect(block.style.left).toBe('90%')
    expect(block.style.width).toBe('10%')
    pointer(block, 'pointerup', 1200)
    expect(stored('span')).toMatchObject({ timeSec: 90, endSec: 100 })
    pointer(block, 'pointerdown', 900)
    pointer(block, 'pointermove', -100)
    pointer(block, 'pointerup', -100)
    expect(stored('span')).toMatchObject({ timeSec: 0, endSec: 10 })
  })

  it('updates stacking during a move and preserves the duration when snapping to a beat', () => {
    renderTimeline([marker('moving', 10, 20), marker('other', 25, 30)])
    const block = element('moving')
    pointer(block, 'pointerdown', 150)
    pointer(block, 'pointermove', 302)
    expect(block.style.left).toBe('25%')
    expect(block.style.width).toBe('10%')
    expect(element('other').style.top).toBe('25px')
    pointer(block, 'pointerup', 302)
    expect(stored('moving')).toMatchObject({ timeSec: 25, endSec: 35 })
  })

  it('moves point markers without adding a length', () => {
    renderTimeline([marker('point', 10)])
    const point = element('point')
    pointer(point, 'pointerdown', 100)
    pointer(point, 'pointermove', 150)
    pointer(point, 'pointerup', 150)
    expect(stored('point').timeSec).toBe(15)
    expect(stored('point').endSec).toBeUndefined()
  })

  it('shift-selects, copies, pastes after the section, and moves the copies together in one undo', () => {
    renderTimeline([marker('first', 10, 15), marker('second', 20, 23), marker('point', 21)])
    clickMarker('first')
    clickMarker('second', true)
    clickMarker('point', true)
    expect(document.activeElement).toBe(element('point'))
    expect(element('first').getAttribute('aria-pressed')).toBe('true')
    expect(element('second').getAttribute('aria-pressed')).toBe('true')
    expect(element('point').getAttribute('aria-pressed')).toBe('true')
    shortcut('c')
    shortcut('v')
    const copies = useShowStore.getState().show!.timelines![0].markers.filter((item) => !['first', 'second', 'point'].includes(item.id))
    expect(copies).toHaveLength(3)
    expect(copies.map((item) => [item.timeSec, item.endSec, item.refs[0]])).toEqual([
      [23, 28, { kind: 'preset', presetId: 'first' }],
      [33, 36, { kind: 'preset', presetId: 'second' }],
      [34, undefined, { kind: 'preset', presetId: 'point' }]
    ])
    expect(copies.every((item) => element(item.id).getAttribute('aria-pressed') === 'true')).toBe(true)
    const firstCopy = element(copies[0].id)
    pointer(firstCopy, 'pointerdown', 230)
    pointer(firstCopy, 'pointermove', 280)
    expect(element(copies[1].id).style.left).toBe('38%')
    pointer(firstCopy, 'pointerup', 280)
    expect(copies.map((item) => [stored(item.id).timeSec, stored(item.id).endSec])).toEqual([[28, 33], [38, 41], [39, undefined]])
    expect(stored('first').timeSec).toBe(10)
    act(() => { useShowStore.getState().undo() })
    expect(copies.map((item) => stored(item.id).timeSec)).toEqual([23, 33, 34])
    act(() => { useShowStore.getState().undo() })
    expect(useShowStore.getState().show!.timelines![0].markers).toHaveLength(3)
    expect(container.textContent).not.toContain('3 cues selected')
  })

  it('clamps a group at both song edges without changing spacing or lengths', () => {
    renderTimeline([marker('first', 10, 15), marker('second', 20, 30)])
    clickMarker('first')
    clickMarker('second', true)
    const first = element('first')
    pointer(first, 'pointerdown', 100)
    pointer(first, 'pointermove', 2000)
    pointer(first, 'pointerup', 2000)
    expect([stored('first').timeSec, stored('first').endSec, stored('second').timeSec, stored('second').endSec]).toEqual([80, 85, 90, 100])
    pointer(first, 'pointerdown', 800)
    pointer(first, 'pointermove', -1000)
    pointer(first, 'pointerup', -1000)
    expect([stored('first').timeSec, stored('first').endSec, stored('second').timeSec, stored('second').endSec]).toEqual([0, 5, 10, 20])
  })

  it('does not paste a section past the end or while playback is locked', () => {
    renderTimeline([marker('first', 70, 80), marker('second', 85, 95)])
    clickMarker('first')
    clickMarker('second', true)
    shortcut('c')
    shortcut('v')
    expect(useShowStore.getState().show!.timelines![0].markers).toHaveLength(2)
    expect(container.textContent).toContain('Not enough room')
    act(() => { useShowStore.getState().setTimelineMode('playback') })
    shortcut('v')
    expect(useShowStore.getState().show!.timelines![0].markers).toHaveLength(2)
    expect(container.textContent).toContain('Switch to Edit mode')
  })

  it('appends repeated pastes and supports deselecting with shift-click', () => {
    renderTimeline([marker('first', 10, 15), marker('second', 20, 25), marker('third', 30, 35)])
    clickMarker('first')
    clickMarker('second', true)
    clickMarker('third', true)
    clickMarker('third', true)
    expect(element('third').getAttribute('aria-pressed')).toBe('false')
    shortcut('c')
    shortcut('v')
    shortcut('v')
    const copies = useShowStore.getState().show!.timelines![0].markers.filter((item) => !['first', 'second', 'third'].includes(item.id))
    expect(copies.map((item) => [item.timeSec, item.endSec])).toEqual([[25, 30], [35, 40], [40, 45], [50, 55]])
  })

  it('deletes a selection as one undoable edit', () => {
    renderTimeline([marker('first', 10, 15), marker('second', 20, 25)])
    clickMarker('first')
    clickMarker('second', true)
    act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Delete' })) })
    expect(useShowStore.getState().show!.timelines![0].markers).toHaveLength(0)
    act(() => { useShowStore.getState().undo() })
    expect(useShowStore.getState().show!.timelines![0].markers).toHaveLength(2)
  })
})
