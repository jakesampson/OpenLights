/** Timeline (Jake, 2 Dec 2026 — his own feature, like NDI Ambience):
 *  a strip that plays an audio file and fires lighting cues from the
 *  audio playhead, so beat drops land exactly with no Go button to
 *  mistime. A song is an audio file reference plus markers; a marker
 *  holds only references to the items it was dragged from (Jake, 2 Dec
 *  2026 — Timeline v3: the marker is just a reference, never a copy
 *  of a cue). The audio itself is never stored in the show file —
 *  only its path. This module holds the pure helpers (testable without
 *  a browser) and the drag payload formats shared by the palette, the
 *  Live panel and the strip. */
import type { TimelineMarkerDef, TimelineRef, TimelineSongDef } from './types'

/** Waveform zoom (Jake, 2 Dec 2026 — Timeline v3): Shift + scroll
 *  zooms the waveform in/out, centred on the cursor. Session-only,
 *  starting at fit-to-width (1). */
export const TIMELINE_ZOOM_MIN = 1
export const TIMELINE_ZOOM_MAX = 30
export const TIMELINE_ZOOM_STEP = 1.25

export function clampTimelineZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return TIMELINE_ZOOM_MIN
  return Math.max(TIMELINE_ZOOM_MIN, Math.min(TIMELINE_ZOOM_MAX, zoom))
}

/** The scrollLeft that keeps the time under the cursor in place
 *  across a zoom step: the content is viewportWidth * zoom wide, so
 *  the time sits at time * pxPerSec from the content's left edge, and
 *  the scroll offset is that minus where the cursor sits in the
 *  viewport. Clamped at 0 — the content never scrolls past its start. */
export function zoomScrollLeft(args: { timeAtCursorSec: number; newZoom: number; viewportWidthPx: number; durationSec: number; cursorXPx: number }): number {
  const { timeAtCursorSec, newZoom, viewportWidthPx, durationSec, cursorXPx } = args
  if (!Number.isFinite(durationSec) || durationSec <= 0 || !Number.isFinite(viewportWidthPx) || viewportWidthPx <= 0) return 0
  const pxPerSec = (viewportWidthPx * newZoom) / durationSec
  return Math.max(0, timeAtCursorSec * pxPerSec - cursorXPx)
}

/** Drag payload from the preset palette (or a Live button's own lists):
 *  the Live drop format, reused so the palette writes one payload for
 *  both drop targets. The timeline reads it first and falls back to the
 *  legacy single-preset MIME. */
export const TIMELINE_DROP_MIME = 'application/x-openlights-timeline-drop'

/** Drag payload from a Live cue button or a cuelist step: the
 *  reference the marker should hold (Jake, 2 Dec 2026 — Timeline
 *  v3: the marker is just a reference to the cue it was dragged
 *  from, not a copy of it). */
export const TIMELINE_REF_MIME = 'application/x-openlights-timeline-ref'

export function encodeTimelineRef(ref: TimelineRef): string {
  return JSON.stringify(ref)
}

export function decodeTimelineRef(text: string): TimelineRef | null {
  try {
    const raw: unknown = JSON.parse(text)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
    const value = raw as Record<string, unknown>
    const str = (field: string): string | null => typeof value[field] === 'string' && (value[field] as string).length > 0 ? (value[field] as string) : null
    switch (value.kind) {
      case 'preset': { const presetId = str('presetId'); return presetId ? { kind: 'preset', presetId } : null }
      case 'effect': { const effectId = str('effectId'); return effectId ? { kind: 'effect', effectId } : null }
      case 'sequence': { const sequenceId = str('sequenceId'); return sequenceId ? { kind: 'sequence', sequenceId } : null }
      case 'cue': { const pageId = str('pageId'); const controlId = str('controlId'); return pageId && controlId ? { kind: 'cue', pageId, controlId } : null }
      case 'step': { const listId = str('listId'); const stepId = str('stepId'); return listId && stepId ? { kind: 'step', listId, stepId } : null }
      default: return null
    }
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

export interface WaveformColumn {
  /** Most negative sample in the column's window (<= 0). */
  min: number
  /** Most positive sample in the column's window (>= 0). */
  max: number
}

/** One min/max pair per displayed pixel (Jake, 2 Dec 2026 — waveform
 *  rework): the waveform is drawn from these columns, not from fixed
 *  buckets, so it is recomputed for the width actually on screen and
 *  stays detailed when zoomed in instead of staying blocky. Min AND
 *  max (not max only) — a max-only bar hides everything between the
 *  drum hits, which is exactly the dynamics Jake could not read. */
export function computeWaveformColumns(channelData: ArrayLike<number>, sampleRate: number, durationSec: number, widthPx: number): WaveformColumn[] {
  const columns: WaveformColumn[] = []
  if (widthPx <= 0 || channelData.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0 || !Number.isFinite(durationSec) || durationSec <= 0) return columns
  const totalSamples = Math.min(channelData.length, Math.floor(durationSec * sampleRate))
  if (totalSamples <= 0) return columns
  const width = Math.floor(widthPx)
  for (let x = 0; x < width; x++) {
    const start = Math.floor((x / width) * totalSamples)
    const end = Math.max(start + 1, Math.floor(((x + 1) / width) * totalSamples))
    let min = 0
    let max = 0
    for (let i = start; i < end && i < totalSamples; i++) {
      const v = channelData[i]
      if (v < min) min = v
      if (v > max) max = v
    }
    columns.push({ min, max })
  }
  return columns
}

/** dB-style amplitude scaling for the waveform (Jake, 2 Dec 2026 —
 *  waveform rework): linear scaling slams everything loud flat at
 *  the ceiling and makes quiet sections unreadable. A -60 dB floor
 *  maps silence to 0, a quiet verse (~-26 dB) to about half height,
 *  and full scale to 1 — so the loud/quiet contrast (drops, drum
 *  hits) reads, and loud sections keep their internal shape instead
 *  of a solid rectangle. Global scaling only — never per-window
 *  normalisation, which would erase the loud/quiet contrast. */
export function logScaleAmplitude(amplitude: number): number {
  const a = Math.abs(amplitude)
  if (!(a > 0) || !Number.isFinite(a)) return 0
  const db = 20 * Math.log10(Math.min(a, 1))
  return Math.max(0, Math.min(1, (db + 60) / 60))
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

/** The markers whose contents are ON at a time, in firing order
 *  (Jake, 2 Dec 2026 — marker length): a point marker counts from
 *  its start on (it holds until superseded), a length-marker only
 *  while the playhead is inside its span (start <= t < end — at
 *  exactly its end it is off). Used by the seek / resume rebuild, so
 *  landing inside a span turns its items on and landing past its end
 *  leaves them off. */
export function markersActiveAt(markers: TimelineMarkerDef[], timeSec: number): TimelineMarkerDef[] {
  return markers
    .filter((m) => m.timeSec <= timeSec && (m.endSec === undefined || timeSec < m.endSec))
    .sort((a, b) => a.timeSec - b.timeSec)
}

/** Sub-rows for markers that overlap in time (Jake, 2 Dec 2026 —
 *  marker length): length-markers that overlap render in separate
 *  rows within the strip, like calendar events, so they stay
 *  readable. A point marker counts as a 1ms span, so two points at
 *  the same time — or a point inside a length-marker's span — also
 *  separate. Point markers can also provide their rendered width in seconds
 *  so their labels do not overlap other markers. */
export function markerRowIndexes(markers: TimelineMarkerDef[], pointWidthsSec?: ReadonlyMap<string, number>): Map<string, number> {
  const sorted = [...markers].sort((a, b) => a.timeSec - b.timeSec || a.id.localeCompare(b.id))
  const rowEnds: number[] = []
  const rows = new Map<string, number>()
  for (const marker of sorted) {
    const end = marker.endSec ?? marker.timeSec + Math.max(0.001, pointWidthsSec?.get(marker.id) ?? 0)
    let row = rowEnds.findIndex((rowEnd) => rowEnd <= marker.timeSec)
    if (row === -1) { row = rowEnds.length; rowEnds.push(end) } else { rowEnds[row] = end }
    rows.set(marker.id, row)
  }
  return rows
}

/** A length as a short duration ("0.5s", "12.0s") — for the marker
 *  detail line and the inspector, where the time-of-day format
 *  (formatTimelineTime) would read as a position, not a span. */
export function formatTimelineDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0.0s'
  if (seconds < 60) return `${seconds.toFixed(1)}s`
  return formatTimelineTime(seconds)
}

/** The duration the waveform lays out against: the decoded audio
 *  length when known, otherwise room for the markers plus a tail
 *  (a song whose file is missing still shows its markers). */
export function timelineDuration(song: TimelineSongDef): number {
  if (song.durationSec && Number.isFinite(song.durationSec) && song.durationSec > 0) return song.durationSec
  const last = song.markers.reduce((max, m) => Math.max(max, m.timeSec), 0)
  return Math.max(60, last + 30)
}
