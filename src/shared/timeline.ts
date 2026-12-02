/** Timeline (Jake, 2 Dec 2026 — his own feature, like NDI Ambience):
 *  a strip that plays an audio file and fires lighting cues from the
 *  audio playhead, so beat drops land exactly with no Go button to
 *  mistime. A song is an audio file reference plus markers; a marker is
 *  an inline cue at an exact time, the same model as a cuelist step's
 *  step.cue (the marker's cue is a full, separate copy — deleting the
 *  marker deletes its cue, the same "kaboooom" rule as the other
 *  holders). The audio itself is never stored in the show file — only
 *  its path. This module holds the pure helpers (testable without a
 *  browser) and the drag payload formats shared by the palette, the
 *  Live panel and the strip. */
import type { TimelineMarkerDef, TimelineSongDef } from './types'

/** Drag payload from the preset palette (or a Live button's own lists):
 *  the Live drop format, reused so the palette writes one payload for
 *  both drop targets. The timeline reads it first and falls back to the
 *  legacy single-preset MIME. */
export const TIMELINE_DROP_MIME = 'application/x-openlights-timeline-drop'

/** Drag payload from a Live cue button or a cuelist step: the id of the
 *  inline cue that marker should copy. */
export const TIMELINE_CUE_MIME = 'application/x-openlights-timeline-cue'

export function encodeTimelineCue(cueId: string): string {
  return JSON.stringify({ cueId })
}

export function decodeTimelineCue(text: string): string | null {
  try {
    const raw: unknown = JSON.parse(text)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const cueId = (raw as Record<string, unknown>).cueId
    return typeof cueId === 'string' && cueId.length > 0 ? cueId : null
  } catch {
    return null
  }
}

/** Snap a time to the beat grid at this BPM (beat = 60 / BPM). */
export function snapToBeat(timeSec: number, bpm: number): number {
  if (!Number.isFinite(timeSec) || !Number.isFinite(bpm) || bpm <= 0) return Math.max(0, timeSec)
  const beat = 60 / bpm
  return Math.max(0, Math.round(timeSec / beat) * beat)
}

/** Time (seconds) for a horizontal position across the waveform. */
export function timeFromX(x: number, width: number, durationSec: number): number {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(durationSec) || durationSec <= 0) return 0
  return Math.max(0, Math.min(durationSec, (x / width) * durationSec))
}

/** Horizontal position (px) for a time. */
export function xFromTime(timeSec: number, width: number, durationSec: number): number {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(durationSec) || durationSec <= 0) return 0
  return Math.max(0, Math.min(width, (timeSec / durationSec) * width))
}

/** m:ss, the time format the transport and ruler use. */
export function formatTimelineTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00'
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

/** Peak heights for the waveform (the Automation panel's method: the
 *  max absolute sample in each bucket, 0–1). */
export function computePeaks(channelData: ArrayLike<number>, bucketCount: number): number[] {
  const peaks: number[] = []
  if (bucketCount <= 0 || channelData.length === 0) return peaks
  const bucketSize = Math.max(1, Math.floor(channelData.length / bucketCount))
  for (let b = 0; b < bucketCount; b++) {
    let max = 0
    const start = b * bucketSize
    for (let i = 0; i < bucketSize && start + i < channelData.length; i++) {
      const v = Math.abs(channelData[start + i])
      if (v > max) max = v
    }
    peaks.push(max)
  }
  return peaks
}

/** Markers the playhead crosses between two audio-clock readings —
 *  the ones to fire now, in time order. A marker fires when the
 *  playhead passes its time (fromSec < t <= toSec); a marker exactly
 *  at the start time was already fired by the previous tick. */
export function markersToFire(markers: TimelineMarkerDef[], fromSec: number, toSec: number): TimelineMarkerDef[] {
  return markers
    .filter((m) => m.timeSec > fromSec && m.timeSec <= toSec)
    .sort((a, b) => a.timeSec - b.timeSec)
}

/** The latest marker at or before a time — the look the rig should
 *  hold after seeking there. */
export function latestMarkerAtOrBefore(markers: TimelineMarkerDef[], timeSec: number): TimelineMarkerDef | undefined {
  let latest: TimelineMarkerDef | undefined
  for (const marker of markers) {
    if (marker.timeSec <= timeSec && (!latest || marker.timeSec >= latest.timeSec)) latest = marker
  }
  return latest
}

/** The duration the waveform lays out against: the decoded audio
 *  length when known, otherwise room for the markers plus a tail
 *  (a song whose file is missing still shows its markers). */
export function timelineDuration(song: TimelineSongDef): number {
  if (song.durationSec && Number.isFinite(song.durationSec) && song.durationSec > 0) return song.durationSec
  const last = song.markers.reduce((max, m) => Math.max(max, m.timeSec), 0)
  return Math.max(60, last + 30)
}
