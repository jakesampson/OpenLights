// Timeline v1 (Jake, 2 Dec 2026): the strip plays an audio file and
// fires cues from the audio playhead, so beat drops land exactly. These
// tests cover the pure helpers — snap, seek math, the firing window,
// the waveform peaks and the drag payload formats — without a browser.
import { describe, expect, it } from 'vitest'
import {
  computePeaks, decodeTimelineCue, encodeTimelineCue, formatTimelineTime,
  latestMarkerAtOrBefore, markersToFire, snapToBeat, timeFromX, timelineDuration,
  xFromTime
} from '../src/shared/timeline'
import type { TimelineMarkerDef, TimelineSongDef } from '../src/shared/types'

const marker = (id: string, timeSec: number): TimelineMarkerDef => ({
  id, timeSec, cue: { id: `cue-${id}`, name: id, presetIds: [], sequenceIds: [], fixtureValues: {}, fadeMs: 500 }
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

describe('encodeTimelineCue / decodeTimelineCue', () => {
  it('round-trips a cue id for a Live button or cuelist step drag', () => {
    expect(decodeTimelineCue(encodeTimelineCue('cue-123'))).toBe('cue-123')
  })

  it('rejects garbage instead of throwing', () => {
    expect(decodeTimelineCue('not json')).toBeNull()
    expect(decodeTimelineCue('{"cueId":123}')).toBeNull()
    expect(decodeTimelineCue('{"cueId":""}')).toBeNull()
    expect(decodeTimelineCue('[]')).toBeNull()
  })
})
