// Timeline v1 (Jake, 2 Dec 2026): the strip plays an audio file and
// fires cues from the audio playhead, so beat drops land exactly. These
// tests cover the pure helpers — snap, seek math, the firing window,
// the waveform peaks and the drag payload formats — without a browser.
// Timeline v3 (Jake, 2 Dec 2026): a marker holds only references to
// the items it was dragged from, never a cue of its own.
import { describe, expect, it } from 'vitest'
import {
  clampTimelineZoom, computePeaks, computeWaveformColumns, decodeTimelineRef, encodeTimelineRef, formatTimelineDuration, formatTimelineTime,
  latestMarkerAtOrBefore, logScaleAmplitude, markersActiveAt, markersToFire, markerRowIndexes, snapToBeat, timeFromX, timelineDuration,
  xFromTime, zoomScrollLeft, TIMELINE_ZOOM_MAX, TIMELINE_ZOOM_MIN, TIMELINE_ZOOM_STEP
} from '../src/shared/timeline'
import type { TimelineMarkerDef, TimelineSongDef } from '../src/shared/types'

const marker = (id: string, timeSec: number, endSec?: number): TimelineMarkerDef => ({
  id, timeSec, fadeMs: 1000, endSec, refs: [{ kind: 'preset', presetId: `preset-${id}` }]
})

const song = (over: Partial<TimelineSongDef> = {}): TimelineSongDef => ({
  id: 'song', name: 'Test Song', bpm: 120, markers: [], ...over
})

describe('snapToBeat', () => {
  it('snaps to the beat grid at the song BPM (beat = 60 / BPM)', () => {
    expect(snapToBeat(10.24, 120)).toBeCloseTo(10.0, 9)
    expect(snapToBeat(10.3, 120)).toBeCloseTo(10.5, 9)
    expect(snapToBeat(10.25, 120)).toBeCloseTo(10.5, 9)
    // The Christmas track is 113 BPM: a beat is 60/113 ≈ 0.531s.
    expect(snapToBeat(1.0, 113)).toBeCloseTo(2 * (60 / 113), 9)
    expect(snapToBeat(0, 120)).toBe(0)
  })

  it('never goes negative and tolerates a bad BPM', () => {
    expect(snapToBeat(-3, 120)).toBe(0)
    expect(snapToBeat(5, 0)).toBe(5)
    expect(snapToBeat(5, -120)).toBe(5)
  })
})

describe('timeFromX / xFromTime', () => {
  it('round-trips and clamps to the waveform', () => {
    expect(timeFromX(250, 500, 60)).toBe(30)
    expect(xFromTime(30, 500, 60)).toBe(250)
    expect(timeFromX(-10, 500, 60)).toBe(0)
    expect(timeFromX(600, 500, 60)).toBe(60)
    expect(xFromTime(90, 500, 60)).toBe(500)
    expect(timeFromX(100, 0, 60)).toBe(0)
  })
})

describe('formatTimelineTime', () => {
  it('formats m:ss', () => {
    expect(formatTimelineTime(0)).toBe('0:00')
    expect(formatTimelineTime(65)).toBe('1:05')
    expect(formatTimelineTime(193.7)).toBe('3:13')
    expect(formatTimelineTime(259)).toBe('4:19')
    expect(formatTimelineTime(-1)).toBe('0:00')
    expect(formatTimelineTime(NaN)).toBe('0:00')
  })
})

describe('computePeaks', () => {
  it('takes the max absolute sample per bucket, like the Automation panel', () => {
    const data = new Float32Array([0.1, -0.9, 0.2, 0.3, 0.0, 0.5])
    const peaks = computePeaks(data, 2)
    expect(peaks).toHaveLength(2)
    expect(peaks[0]).toBeCloseTo(0.9, 5)
    expect(peaks[1]).toBeCloseTo(0.5, 5)
    const fine = computePeaks(data, 6)
    expect(fine).toHaveLength(6)
    fine.forEach((p, i) => expect(p).toBeCloseTo(Math.abs(data[i]), 5))
  })

  it('keeps loud and quiet sections distinct for the waveform', () => {
    const data = new Float32Array(1000)
    data.fill(0.9, 0, 500)
    data.fill(0.1, 500, 1000)
    const peaks = computePeaks(data, 10)
    expect(peaks.slice(0, 5).every((p) => p > 0.8)).toBe(true)
    expect(peaks.slice(5).every((p) => p < 0.2)).toBe(true)
  })

  it('returns an empty list for empty input', () => {
    expect(computePeaks(new Float32Array(0), 10)).toEqual([])
    expect(computePeaks(new Float32Array([0.5]), 0)).toEqual([])
  })
})

describe('computeWaveformColumns', () => {
  it('gives one min/max pair per pixel, from the samples in that pixel window', () => {
    // 10 samples over 1s at 10 Hz: sample i sits at t = i/10.
    const data = new Float32Array([0.1, -0.9, 0.2, 0.3, 0.0, 0.5, -0.4, 0.7, -0.2, 0.1])
    const cols = computeWaveformColumns(data, 10, 1, 2)
    expect(cols).toHaveLength(2)
    expect(cols[0].min).toBeCloseTo(-0.9, 5)
    expect(cols[0].max).toBeCloseTo(0.3, 5)
    expect(cols[1].min).toBeCloseTo(-0.4, 5)
    expect(cols[1].max).toBeCloseTo(0.7, 5)
  })

  it('keeps a loud section from reading as a flat ceiling — the troughs between hits survive', () => {
    // A loud section: a drum hit (1.0) then a quiet gap (0.1) in
    // every 0.1s, for 1s. A max-only bucket would read 1.0 across
    // the whole second; the columns must show the gaps too.
    const rate = 1000
    const data = new Float32Array(rate)
    for (let i = 0; i < rate; i++) {
      const t = i / rate
      const inHit = (t % 0.1) < 0.01
      data[i] = inHit ? 0.9 * Math.sin(2 * Math.PI * 100 * t) : 0.1 * Math.sin(2 * Math.PI * 100 * t)
    }
    const cols = computeWaveformColumns(data, rate, 1, 100)
    const maxes = cols.map((c) => c.max)
    const mins = cols.map((c) => c.min)
    // Some columns sit inside a hit (tall), others inside a gap (short).
    expect(Math.max(...maxes)).toBeGreaterThan(0.8)
    expect(Math.min(...maxes)).toBeLessThan(0.3)
    expect(Math.min(...mins)).toBeLessThan(-0.8)
    expect(Math.max(...mins)).toBeGreaterThan(-0.3)
  })

  it('stays detailed when zoomed: more pixels means finer columns, not the same buckets stretched', () => {
    const rate = 1000
    const data = new Float32Array(rate)
    for (let i = 0; i < rate; i++) data[i] = Math.sin(2 * Math.PI * 5 * (i / rate))
    const coarse = computeWaveformColumns(data, rate, 1, 10)
    const fine = computeWaveformColumns(data, rate, 1, 100)
    expect(fine).toHaveLength(100)
    // The fine columns track the 5 Hz wave: neighbouring columns
    // differ, instead of all sharing one bucket's max.
    const diffs = fine.slice(1).map((c, i) => Math.abs(c.max - fine[i].max))
    expect(Math.max(...diffs)).toBeGreaterThan(0.05)
    expect(coarse).toHaveLength(10)
  })

  it('returns nothing for empty or invalid input', () => {
    expect(computeWaveformColumns(new Float32Array(0), 1000, 1, 10)).toEqual([])
    expect(computeWaveformColumns(new Float32Array([0.5]), 1000, 1, 0)).toEqual([])
    expect(computeWaveformColumns(new Float32Array([0.5]), 0, 1, 10)).toEqual([])
  })
})

describe('logScaleAmplitude', () => {
  it('maps silence to 0 and full scale to 1', () => {
    expect(logScaleAmplitude(0)).toBe(0)
    expect(logScaleAmplitude(-0)).toBe(0)
    expect(logScaleAmplitude(1)).toBe(1)
    expect(logScaleAmplitude(-1)).toBe(1)
    expect(logScaleAmplitude(NaN)).toBe(0)
  })

  it('lifts quiet sections so they stay visible, instead of linear scaling crushing them', () => {
    // A quiet verse at 0.05 amplitude: linear would draw it at 5%
    // height (invisible); dB scaling draws it at about half height.
    expect(logScaleAmplitude(0.05)).toBeGreaterThan(0.4)
    expect(logScaleAmplitude(0.05)).toBeLessThan(0.6)
    // And it is monotonic: louder always draws taller.
    expect(logScaleAmplitude(0.5)).toBeGreaterThan(logScaleAmplitude(0.1))
    expect(logScaleAmplitude(0.9)).toBeGreaterThan(logScaleAmplitude(0.5))
    // -6 dB (half amplitude) sits at 0.9, not 0.5 — the top is
    // compressed, which is what stops loud sections slamming flat.
    expect(logScaleAmplitude(0.5)).toBeCloseTo(0.9, 2)
  })
})

describe('markersToFire', () => {
  const markers = [marker('a', 5), marker('b', 10), marker('c', 15)]

  it('fires markers the playhead crosses, in time order', () => {
    expect(markersToFire(markers, 0, 12).map((m) => m.id)).toEqual(['a', 'b'])
    expect(markersToFire(markers, 5, 15).map((m) => m.id)).toEqual(['b', 'c'])
    expect(markersToFire(markers, 16, 20)).toEqual([])
  })

  it('does not re-fire a marker exactly at the start of the window', () => {
    // A marker at fromSec was already fired by the previous tick.
    expect(markersToFire(markers, 10, 11).map((m) => m.id)).toEqual([])
  })

  it('fires a marker exactly at the end of the window', () => {
    expect(markersToFire(markers, 9, 10).map((m) => m.id)).toEqual(['b'])
  })

  it('sorts out-of-order markers by time', () => {
    const shuffled = [marker('c', 15), marker('a', 5), marker('b', 10)]
    expect(markersToFire(shuffled, 0, 20).map((m) => m.id)).toEqual(['a', 'b', 'c'])
  })

  it('fires a marker at exactly 0:00 when the window starts just before 0 (Jake, 2 Dec 2026 — FIX 1: a fresh pass starts the last-checked time at -0.001, so the crossing check catches the 0:00 marker)', () => {
    const markers = [marker('a', 0), marker('b', 5)]
    expect(markersToFire(markers, -0.001, 0.1).map((m) => m.id)).toEqual(['a'])
    // The old start (last-checked = 0) never crossed it.
    expect(markersToFire(markers, 0, 0.1).map((m) => m.id)).toEqual([])
  })
})

describe('latestMarkerAtOrBefore', () => {
  const markers = [marker('a', 5), marker('b', 10), marker('c', 15)]

  it('returns the latest marker at or before the time (the look to hold after a seek)', () => {
    expect(latestMarkerAtOrBefore(markers, 12)?.id).toBe('b')
    expect(latestMarkerAtOrBefore(markers, 10)?.id).toBe('b')
    expect(latestMarkerAtOrBefore(markers, 4)).toBeUndefined()
    expect(latestMarkerAtOrBefore(markers, 99)?.id).toBe('c')
  })
})

describe('markersActiveAt', () => {
  // A point marker (a), a length-marker (b: 10–15s) and a later point
  // marker (c): the seek / resume rebuild must turn b on only while
  // the playhead is inside its span.
  const markers = [marker('a', 5), marker('b', 10, 15), marker('c', 20)]
  it('counts point markers from their start on', () => {
    expect(markersActiveAt(markers, 7).map((m) => m.id)).toEqual(['a'])
    expect(markersActiveAt(markers, 22).map((m) => m.id)).toEqual(['a', 'c'])
  })
  it('counts a length-marker only inside its span (start <= t < end)', () => {
    expect(markersActiveAt(markers, 10).map((m) => m.id)).toEqual(['a', 'b'])
    expect(markersActiveAt(markers, 12).map((m) => m.id)).toEqual(['a', 'b'])
    expect(markersActiveAt(markers, 15).map((m) => m.id)).toEqual(['a'])
    expect(markersActiveAt(markers, 17).map((m) => m.id)).toEqual(['a'])
  })
  it('returns them in firing order', () => {
    const shuffled = [markers[2], markers[0], markers[1]]
    expect(markersActiveAt(shuffled, 12).map((m) => m.id)).toEqual(['a', 'b'])
  })
})

describe('formatTimelineDuration', () => {
  it('formats a short length as seconds with one decimal', () => {
    expect(formatTimelineDuration(0.5)).toBe('0.5s')
    expect(formatTimelineDuration(12)).toBe('12.0s')
  })
  it('formats a long length as m:ss', () => {
    expect(formatTimelineDuration(65)).toBe('1:05')
  })
  it('tolerates a bad value', () => {
    expect(formatTimelineDuration(-1)).toBe('0.0s')
    expect(formatTimelineDuration(NaN)).toBe('0.0s')
  })
})

describe('markerRowIndexes', () => {
  it('puts overlapping length-markers in separate sub-rows', () => {
    const rows = markerRowIndexes([marker('a', 5, 15), marker('b', 10, 20)])
    expect(rows.get('a')).toBe(0)
    expect(rows.get('b')).toBe(1)
  })
  it('keeps non-overlapping markers on the top row', () => {
    const rows = markerRowIndexes([marker('a', 5, 10), marker('b', 10, 20), marker('c', 25)])
    expect(rows.get('a')).toBe(0)
    expect(rows.get('b')).toBe(0)
    expect(rows.get('c')).toBe(0)
  })
  it('separates two point markers at the same time, and a point inside a length span', () => {
    const rows = markerRowIndexes([marker('a', 5), marker('b', 5), marker('c', 10, 20), marker('d', 12)])
    expect(rows.get('a')).toBe(0)
    expect(rows.get('b')).toBe(1)
    expect(rows.get('c')).toBe(0)
    expect(rows.get('d')).toBe(1)
  })
  it('lets a point at exactly a length-marker\'s end share the row', () => {
    const rows = markerRowIndexes([marker('a', 5, 10), marker('b', 10)])
    expect(rows.get('a')).toBe(0)
    expect(rows.get('b')).toBe(0)
  })
  it('reuses a freed row for a later marker', () => {
    const rows = markerRowIndexes([marker('a', 5, 10), marker('b', 6, 12), marker('c', 11, 15)])
    expect(rows.get('a')).toBe(0)
    expect(rows.get('b')).toBe(1)
    expect(rows.get('c')).toBe(0)
  })
  it('separates contained spans regardless of their input order', () => {
    const rows = markerRowIndexes([marker('inner', 8, 12), marker('outer', 5, 20), marker('crossing', 19, 25)])
    expect(rows.get('outer')).toBe(0)
    expect(rows.get('inner')).toBe(1)
    expect(rows.get('crossing')).toBe(1)
  })
  it('stacks markers that overlap a point marker label, but reuses the row at its edge', () => {
    const rows = markerRowIndexes(
      [marker('point', 5), marker('span', 8, 10), marker('later', 11, 12)],
      new Map([['point', 6]])
    )
    expect(rows.get('point')).toBe(0)
    expect(rows.get('span')).toBe(1)
    expect(rows.get('later')).toBe(0)
  })
})

describe('timelineDuration', () => {
  it('prefers the decoded audio length', () => {
    expect(timelineDuration(song({ durationSec: 259, markers: [marker('a', 5)] }))).toBe(259)
  })

  it('falls back to the last marker plus a tail, with a 60s floor', () => {
    expect(timelineDuration(song({ markers: [marker('a', 40)] }))).toBe(70)
    expect(timelineDuration(song({ markers: [] }))).toBe(60)
    expect(timelineDuration(song({ markers: [marker('a', 5)] }))).toBe(60)
  })
})

describe('encodeTimelineRef / decodeTimelineRef', () => {
  it('round-trips every reference kind for a Live button, cuelist step or palette drag', () => {
    const refs = [
      { kind: 'preset', presetId: 'preset-1' },
      { kind: 'effect', effectId: 'fx-1' },
      { kind: 'sequence', sequenceId: 'seq-1' },
      { kind: 'cue', pageId: 'page', controlId: 'b1' },
      { kind: 'step', listId: 'list', stepId: 's1' }
    ] as const
    for (const ref of refs) expect(decodeTimelineRef(encodeTimelineRef(ref))).toEqual(ref)
  })

  it('rejects garbage instead of throwing', () => {
    expect(decodeTimelineRef('not json')).toBeNull()
    expect(decodeTimelineRef('{"kind":"cue","pageId":123,"controlId":"b1"}')).toBeNull()
    expect(decodeTimelineRef('{"kind":"cue","pageId":"page"}')).toBeNull()
    expect(decodeTimelineRef('{"kind":"cue","pageId":"","controlId":"b1"}')).toBeNull()
    expect(decodeTimelineRef('{"kind":"nope"}')).toBeNull()
    expect(decodeTimelineRef('[]')).toBeNull()
  })
})

describe('zoom (Jake, 2 Dec 2026 — Shift + scroll zooms the waveform, centred on the cursor)', () => {
  it('clamps the zoom to fit-to-width (1) through 8x', () => {
    expect(clampTimelineZoom(1)).toBe(1)
    expect(clampTimelineZoom(0.5)).toBe(TIMELINE_ZOOM_MIN)
    expect(clampTimelineZoom(100)).toBe(TIMELINE_ZOOM_MAX)
    expect(clampTimelineZoom(NaN)).toBe(TIMELINE_ZOOM_MIN)
    expect(clampTimelineZoom(2 * TIMELINE_ZOOM_STEP)).toBeCloseTo(2.5, 9)
  })

  it('keeps the time under the cursor in place across a zoom step', () => {
    // A 60s song in a 1000px viewport, cursor at 400px, zooming 1 → 2:
    // the time under the cursor is 24s; at 2x it sits at 800px from the
    // content's left edge, so scrollLeft is 800 − 400 = 400.
    expect(zoomScrollLeft({ timeAtCursorSec: 24, newZoom: 2, viewportWidthPx: 1000, durationSec: 60, cursorXPx: 400 })).toBe(400)
    // Zooming out to fit puts the scroll back at the start.
    expect(zoomScrollLeft({ timeAtCursorSec: 24, newZoom: 1, viewportWidthPx: 1000, durationSec: 60, cursorXPx: 400 })).toBe(0)
    // The content never scrolls past its start.
    expect(zoomScrollLeft({ timeAtCursorSec: 1, newZoom: 8, viewportWidthPx: 1000, durationSec: 60, cursorXPx: 900 })).toBe(0)
    expect(zoomScrollLeft({ timeAtCursorSec: 0, newZoom: 2, viewportWidthPx: 0, durationSec: 60, cursorXPx: 0 })).toBe(0)
  })
})
