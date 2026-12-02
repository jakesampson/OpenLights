/** Timeline strip (Jake, 2 Dec 2026): a horizontal panel between the
 *  Preview and the Design / Live tab area that plays an audio file and
 *  fires lighting cues from the audio playhead, so beat drops land
 *  exactly with no Go button to mistime. The audio plays out of this
 *  machine; the firing loop reads the audio element's currentTime (the
 *  audio clock), never a separate timer.
 *
 *  Layout (Jake's words): the strip spans the main column only, up to
 *  the preset palette — the palette stays on the right and no other
 *  existing UI moves. The strip is visible in both the Design and Live
 *  tabs, and hides/shows from the Panels menu like the other panels.
 *
 *  Drop sources: preset palette rows (one preset, or several
 *  multi-selected at once), Live cue buttons, and cuelist steps. A
 *  drop on empty waveform makes a marker; a drop on an existing marker
 *  adds to that marker's cue. There is no cue list in the palette.
 *
 *  Edit / Playback mode (session-only, default Edit): Playback locks
 *  the strip — markers cannot move, drops are rejected, and the
 *  palette / Live drag sources are disabled — so nothing can be
 *  accidentally edited while playing live. Transport still works. */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useShowStore, activeCueId } from '../stores/showStore'
import { computePeaks, decodeTimelineCue, formatTimelineTime, latestMarkerAtOrBefore, markersToFire, snapToBeat, timeFromX, timelineDuration, TIMELINE_CUE_MIME, TIMELINE_DROP_MIME } from '@shared/timeline'
import { decodeLiveDrop, LEGACY_PRESET_MIME, LIVE_DROP_MIME } from '../lib/liveDrops'
import { contrastingTextColor, liveControlButtonColor } from '../lib/liveButtonColor'
import { resolveCueValues } from '@shared/cueResolution'
import type { CueDef, LiveControl, TimelineMarkerDef, TimelineSongDef } from '@shared/types'

const WAVEFORM_BUCKETS = 800
const NEAR_MARKER_PX = 8

function cueSummary(cue: CueDef, presets: { id: string; name: string }[], sequences: { id: string; name: string }[], effects: { id: string; name: string }[] = []): string {
  const parts: string[] = []
  for (const id of cue.presetIds ?? []) {
    const preset = presets.find((p) => p.id === id)
    if (preset) parts.push(preset.name)
  }
  for (const id of cue.sequenceIds ?? []) {
    const sequence = sequences.find((s) => s.id === id)
    if (sequence) parts.push(sequence.name)
  }
  // A marker's effects (Jake, 2 Dec 2026 — Timeline/Cue v2): named
  // in the detail line with the rest of the cue's contents.
  for (const id of cue.effectIds ?? []) {
    const effect = effects.find((e) => e.id === id)
    if (effect) parts.push(effect.name)
  }
  const adHocCount = Object.keys(cue.fixtureValues ?? {}).length
  if (adHocCount) parts.push(`${adHocCount} fixture${adHocCount === 1 ? '' : 's'} ad-hoc`)
  return parts.join(' + ') || 'Empty cue'
}

function markerColor(marker: TimelineMarkerDef, presets: Parameters<typeof liveControlButtonColor>[1]): string {
  const control = { id: marker.id, name: marker.cue.name, type: 'push', presetIds: [], cue: marker.cue } as LiveControl
  return liveControlButtonColor(control, presets) ?? '#8b9bb4'
}

export function TimelineStrip() {
  const show = useShowStore((s) => s.show)
  const presets = useShowStore((s) => s.presets)
  const effects = useShowStore((s) => s.effects)
  const songs = show?.timelines ?? []
  const timelineMode = useShowStore((s) => s.timelineMode)
  const setTimelineMode = useShowStore((s) => s.setTimelineMode)
  const activeCueRef = useShowStore((s) => s.activeCueRef)
  const fixtures = show?.fixtures ?? []

  const [selectedSongId, setSelectedSongId] = useState<string | null>(null)
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null)
  const [snap, setSnap] = useState(true)
  const [playing, setPlaying] = useState(false)
  const [playheadSec, setPlayheadSec] = useState(0)
  const [audioUrl, setAudioUrl] = useState('')
  const [audioMissing, setAudioMissing] = useState(false)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [peaks, setPeaks] = useState<number[]>([])
  const [decodedDuration, setDecodedDuration] = useState(0)
  const [dragMarker, setDragMarker] = useState<{ id: string; timeSec: number } | null>(null)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const lastTimeRef = useRef(0)
  const firedRef = useRef<Set<string>>(new Set())
  const markersRef = useRef<TimelineMarkerDef[]>([])
  const playingRef = useRef(false)
  const markerDragRef = useRef<{ id: string; startX: number; startTime: number; moved: boolean } | null>(null)

  const song: TimelineSongDef | null = useMemo(() => {
    if (!songs.length) return null
    return songs.find((item) => item.id === selectedSongId) ?? songs[0]
  }, [songs, selectedSongId])
  const songId = song?.id ?? null
  const markers = song?.markers ?? []
  const duration = decodedDuration > 0 ? decodedDuration : timelineDuration(song ?? { id: '', name: '', bpm: 120, markers: [] })
  const editMode = timelineMode === 'edit'
  markersRef.current = markers

  // The look the timeline is currently driving, if any — used to
  // release it on Stop and to show what is playing.
  const activeTimelineMarker = activeCueRef?.kind === 'timeline' && activeCueRef.songId === songId
    ? markers.find((m) => m.id === activeCueRef.markerId)
    : undefined

  // --- audio loading -------------------------------------------------------
  // Restore the selected song's file (the Automation panel's pattern:
  // the main process returns a data URL, the renderer decodes it for
  // the waveform). A file that moved shows "audio file missing" — the
  // markers still render, but the song cannot play until it is
  // re-linked.
  useEffect(() => {
    if (!song?.audioPath) {
      setAudioUrl('')
      setAudioMissing(false)
      setAudioError(null)
      setPeaks([])
      setDecodedDuration(0)
      return
    }
    let cancelled = false
    setAudioMissing(false)
    setAudioError(null)
    void (async () => {
      if (!window.electronAPI) return
      const result = await window.electronAPI.loadAudio(song.audioPath)
      if (cancelled) return
      if (!result.success || !result.dataUrl) {
        setAudioMissing(true)
        setAudioUrl('')
        setPeaks([])
        setDecodedDuration(0)
        return
      }
      setAudioUrl(result.dataUrl)
      try {
        const ctx = new AudioContext()
        const binary = atob(result.dataUrl.split(',')[1] ?? '')
        const bytes = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
        const buffer = await ctx.decodeAudioData(bytes.buffer.slice(0))
        await ctx.close()
        if (cancelled) return
        setPeaks(computePeaks(buffer.getChannelData(0), WAVEFORM_BUCKETS))
        setDecodedDuration(buffer.duration)
        if (buffer.duration > 0 && Math.abs((song.durationSec ?? 0) - buffer.duration) > 0.5) {
          useShowStore.getState().updateTimelineSong(song.id, { durationSec: Math.round(buffer.duration * 10) / 10 })
        }
      } catch (e) {
        if (!cancelled) setAudioError(e instanceof Error ? e.message : 'Could not decode this audio file')
      }
    })()
    return () => { cancelled = true }
  }, [song?.id, song?.audioPath]) // eslint-disable-line react-hooks/exhaustive-deps

  // --- waveform drawing ----------------------------------------------------
  useEffect(() => {
    const canvas = canvasRef.current
    const wrap = wrapRef.current
    if (!canvas || !wrap) return
    const draw = () => {
      const dpr = window.devicePixelRatio || 1
      const rect = wrap.getBoundingClientRect()
      if (rect.width < 10) return
      canvas.width = rect.width * dpr
      canvas.height = rect.height * dpr
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, rect.width, rect.height)
      const width = rect.width
      const height = rect.height
      const rulerH = 16
      const xFor = (t: number) => (t / duration) * width
      // Beat grid at the song's BPM (beat = 60 / BPM); bar lines
      // stronger, like the Automation panel's waveform.
      const bpm = song?.bpm ?? 120
      if (bpm > 0) {
        const beat = 60 / bpm
        ctx.lineWidth = 1
        for (let t = 0, i = 0; t <= duration; t += beat, i++) {
          const x = xFor(t)
          ctx.strokeStyle = i % 4 === 0 ? 'rgba(129,140,248,0.30)' : 'rgba(255,255,255,0.07)'
          ctx.beginPath()
          ctx.moveTo(x, rulerH)
          ctx.lineTo(x, height)
          ctx.stroke()
        }
      }
      // Time ruler.
      ctx.fillStyle = 'rgba(255,255,255,0.45)'
      ctx.font = '10px ui-sans-serif, system-ui, sans-serif'
      for (let t = 0; t <= duration; t += 15) {
        ctx.fillText(formatTimelineTime(t), xFor(t) + 3, 11)
      }
      if (peaks.length) {
        const mid = rulerH + (height - rulerH) / 2
        const barWidth = width / peaks.length
        ctx.fillStyle = 'rgb(99, 102, 241)'
        for (let i = 0; i < peaks.length; i++) {
          const h = Math.max(1, peaks[i] * (height - rulerH) * 0.9)
          ctx.fillRect(i * barWidth, mid - h / 2, Math.max(barWidth * 0.7, 1), h)
        }
      } else if (audioMissing) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)'
        ctx.font = '11px ui-sans-serif, system-ui, sans-serif'
        ctx.fillText('Audio file missing — markers still show; re-link the file to play.', 10, rulerH + 24)
      } else if (!song?.audioPath) {
        ctx.fillStyle = 'rgba(255,255,255,0.35)'
        ctx.font = '11px ui-sans-serif, system-ui, sans-serif'
        ctx.fillText('No audio file yet.', 10, rulerH + 24)
      }
    }
    draw()
    // ResizeObserver does not exist in jsdom tests — the size simply
    // stays at the first draw there (the DesignTab wheel's pattern).
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(draw)
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [peaks, duration, song?.bpm, song?.audioPath, audioMissing])

  // --- transport -----------------------------------------------------------
  const stopPlayback = (releaseCue: boolean) => {
    const audio = audioRef.current
    if (audio) { audio.pause(); audio.currentTime = 0 }
    setPlaying(false)
    playingRef.current = false
    setPlayheadSec(0)
    lastTimeRef.current = 0
    firedRef.current = new Set()
    if (releaseCue) {
      const state = useShowStore.getState()
      if (state.activeCueRef?.kind === 'timeline') state.deactivateCue()
    }
  }

  const selectSong = (id: string) => {
    if (id === songId) return
    if (playingRef.current || playheadSec > 0) stopPlayback(true)
    setSelectedSongId(id)
    setSelectedMarkerId(null)
    setDragMarker(null)
  }

  const playSong = (id: string) => {
    const target = songs.find((item) => item.id === id)
    if (!target || !audioUrl || audioMissing) return
    if (id !== songId) {
      stopPlayback(true)
      setSelectedSongId(id)
      setSelectedMarkerId(null)
    }
    const audio = audioRef.current
    if (!audio) return
    if (playheadSec >= duration - 0.05) {
      audio.currentTime = 0
      setPlayheadSec(0)
      lastTimeRef.current = 0
      firedRef.current = new Set()
    } else {
      audio.currentTime = playheadSec
      lastTimeRef.current = playheadSec
      firedRef.current = new Set(markersRef.current.filter((m) => m.timeSec <= playheadSec).map((m) => m.id))
    }
    void audio.play().then(() => { setPlaying(true); playingRef.current = true }).catch((e) => { console.error('Timeline playback failed', e) })
  }

  const pauseSong = () => {
    audioRef.current?.pause()
    setPlaying(false)
    playingRef.current = false
  }

  // The firing loop: read the AUDIO clock every frame and fire each
  // marker as the playhead crosses its time. Never a setTimeout chain,
  // never a separate timer — the audio element is the clock, so a
  // mistimed press cannot shift the drops (Jake, 2 Dec 2026).
  useEffect(() => {
    if (!playing) return
    let raf = 0
    const loop = () => {
      const audio = audioRef.current
      if (!audio) return
      const now = audio.currentTime
      const prev = lastTimeRef.current
      if (now < prev) {
        // Seeked backwards while playing: markers behind the new
        // position count as already fired, so they do not re-fire.
        firedRef.current = new Set(markersRef.current.filter((m) => m.timeSec <= now).map((m) => m.id))
      }
      const state = useShowStore.getState()
      for (const marker of markersToFire(markersRef.current, prev, now)) {
        if (firedRef.current.has(marker.id)) continue
        firedRef.current.add(marker.id)
        // The SAME activation path a Live button press uses: the cue's
        // own fadeMs is the transition, and the look holds until the
        // next marker.
        state.activateCue(marker.cue.id)
      }
      lastTimeRef.current = now
      setPlayheadSec(now)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  // Leaving the strip unmounts the <audio> element; don't leave the
  // transport stuck in a "playing" state or the cue latched when it
  // does (the Automation panel's pattern).
  useEffect(() => () => {
    playingRef.current = false
    const state = useShowStore.getState()
    if (state.activeCueRef?.kind === 'timeline') state.deactivateCue()
  }, [])

  const applyLookAt = (timeSec: number) => {
    const state = useShowStore.getState()
    const marker = latestMarkerAtOrBefore(markersRef.current, timeSec)
    if (marker) {
      if (activeCueId(state) !== marker.cue.id) state.activateCue(marker.cue.id)
    } else if (state.activeCueRef?.kind === 'timeline') {
      state.deactivateCue()
    }
  }

  const seekTo = (timeSec: number) => {
    const t = Math.max(0, Math.min(duration, timeSec))
    const audio = audioRef.current
    if (audio) audio.currentTime = t
    setPlayheadSec(t)
    lastTimeRef.current = t
    firedRef.current = new Set(markersRef.current.filter((m) => m.timeSec <= t).map((m) => m.id))
    if (!playingRef.current) applyLookAt(t)
  }

  const handleWaveClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('[data-marker]')) return
    if (markerDragRef.current?.moved) return
    const wrap = wrapRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    let t = timeFromX(event.clientX - rect.left, rect.width, duration)
    if (snap) t = snapToBeat(t, song?.bpm ?? 120)
    seekTo(t)
  }

  // --- marker dragging -----------------------------------------------------
  const beginMarkerDrag = (event: React.PointerEvent, marker: TimelineMarkerDef) => {
    if (!editMode) { setSelectedMarkerId(marker.id); return }
    event.stopPropagation()
    event.preventDefault()
    markerDragRef.current = { id: marker.id, startX: event.clientX, startTime: marker.timeSec, moved: false }
    setSelectedMarkerId(marker.id)
    try { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId) } catch { /* synthetic events may not own the pointer */ }
  }

  const moveMarkerDrag = (event: React.PointerEvent) => {
    const drag = markerDragRef.current
    const wrap = wrapRef.current
    if (!drag || !wrap) return
    const rect = wrap.getBoundingClientRect()
    const dx = event.clientX - drag.startX
    if (Math.abs(dx) > 2) drag.moved = true
    if (!drag.moved) return
    let t = drag.startTime + (dx / rect.width) * duration
    t = Math.max(0, Math.min(duration, t))
    if (snap) t = snapToBeat(t, song?.bpm ?? 120)
    setDragMarker({ id: drag.id, timeSec: t })
  }

  const endMarkerDrag = () => {
    const drag = markerDragRef.current
    markerDragRef.current = null
    if (!drag || !drag.moved || !dragMarker) { setDragMarker(null); return }
    if (songId) useShowStore.getState().updateTimelineMarker(songId, drag.id, { timeSec: dragMarker.timeSec })
    setDragMarker(null)
  }

  // --- drops ---------------------------------------------------------------
  const hasTimelineDrop = (event: React.DragEvent) =>
    event.dataTransfer.types.includes(TIMELINE_CUE_MIME) ||
    event.dataTransfer.types.includes(TIMELINE_DROP_MIME) ||
    event.dataTransfer.types.includes(LIVE_DROP_MIME) ||
    event.dataTransfer.types.includes(LEGACY_PRESET_MIME)

  const timeFromDropEvent = (event: React.DragEvent): number => {
    const wrap = wrapRef.current
    if (!wrap) return 0
    const rect = wrap.getBoundingClientRect()
    let t = timeFromX(event.clientX - rect.left, rect.width, duration)
    if (snap) t = snapToBeat(t, song?.bpm ?? 120)
    return t
  }

  const markerNearDrop = (event: React.DragEvent): TimelineMarkerDef | undefined => {
    const wrap = wrapRef.current
    if (!wrap) return undefined
    const rect = wrap.getBoundingClientRect()
    const x = event.clientX - rect.left
    let nearest: TimelineMarkerDef | undefined
    let nearestDx = NEAR_MARKER_PX + 1
    for (const marker of markers) {
      const time = dragMarker?.id === marker.id ? dragMarker.timeSec : marker.timeSec
      const dx = Math.abs((time / duration) * rect.width - x)
      if (dx < nearestDx) { nearestDx = dx; nearest = marker }
    }
    return nearest
  }

  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault()
    if (!editMode || !songId) return
    const state = useShowStore.getState()
    const t = timeFromDropEvent(event)
    // A cue button or cuelist step: place a copy of that cue.
    const cueText = event.dataTransfer.getData(TIMELINE_CUE_MIME)
    if (cueText) {
      const cueId = decodeTimelineCue(cueText)
      if (cueId) {
        const markerId = state.addTimelineMarkerFromCue(songId, t, cueId)
        if (markerId) setSelectedMarkerId(markerId)
      }
      return
    }
    // A palette payload (multi-select included) or the legacy single
    // preset: on an existing marker it joins that marker's cue, on
    // empty waveform it makes a new marker holding all of them.
    const encoded = event.dataTransfer.getData(TIMELINE_DROP_MIME) || event.dataTransfer.getData(LIVE_DROP_MIME)
    const legacy = !encoded ? event.dataTransfer.getData(LEGACY_PRESET_MIME) : ''
    const payload = encoded ? decodeLiveDrop(encoded) : legacy ? { presetIds: [legacy], sequenceIds: [], effectIds: [] } : null
    if (!payload) return
    const near = markerNearDrop(event)
    if (near) {
      state.addToTimelineMarker(songId, near.id, payload)
      setSelectedMarkerId(near.id)
      return
    }
    const markerId = state.addTimelineMarkerFromDrop(songId, t, payload)
    if (markerId) setSelectedMarkerId(markerId)
  }

  // --- add / locate / remove ----------------------------------------------
  const handleAddSong = () => {
    if (!window.electronAPI) return
    void window.electronAPI.loadAudio().then((result) => {
      if (!result.success || result.canceled || !result.path) return
      const id = useShowStore.getState().addTimelineSong(result.name ?? 'Untitled song', result.path, 120)
      setSelectedSongId(id)
      setSelectedMarkerId(null)
    })
  }

  const handleLocateSong = () => {
    if (!song || !window.electronAPI) return
    void window.electronAPI.loadAudio().then((result) => {
      if (!result.success || result.canceled || !result.path) return
      useShowStore.getState().updateTimelineSong(song.id, { audioPath: result.path, name: result.name ?? song.name })
    })
  }

  const deleteSelectedMarker = () => {
    if (!songId || !selectedMarkerId) return
    const state = useShowStore.getState()
    const marker = markers.find((m) => m.id === selectedMarkerId)
    if (marker && activeCueId(state) === marker.cue.id) state.deactivateCue()
    state.removeTimelineMarker(songId, selectedMarkerId)
    setSelectedMarkerId(null)
  }

  const handleStripKeyDown = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement | null
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
    if (event.key === ' ') {
      // Space toggles play/pause only inside the strip — it must not
      // reach the app's global Space (Go) handler.
      if (target?.closest('button')) return
      event.preventDefault()
      event.stopPropagation()
      if (!songId || !audioUrl || audioMissing) return
      if (playingRef.current) pauseSong()
      else playSong(songId)
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedMarkerId) {
      event.preventDefault()
      event.stopPropagation()
      deleteSelectedMarker()
    }
  }

  const selectedMarker = markers.find((m) => m.id === selectedMarkerId)
  const visibleMarkers = dragMarker
    ? markers.map((m) => (m.id === dragMarker.id ? { ...m, timeSec: dragMarker.timeSec } : m))
    : markers

  return (
    <section
      aria-label="Timeline"
      data-testid="timeline-strip"
      tabIndex={0}
      onKeyDown={handleStripKeyDown}
      className="flex-none border-b border-line bg-panel"
      style={{ height: 208 }}
    >
      <div className="flex h-full min-h-0">
        {/* Track list: one row per song, each with its own transport. */}
        <div className="flex w-56 flex-none flex-col gap-1 overflow-y-auto border-r border-line p-2" aria-label="Timeline tracks">
          <div className="px-1 text-[10px] font-semibold uppercase tracking-wider text-dim">Tracks</div>
          {songs.map((item) => {
            const isSelected = item.id === songId
            const isPlaying = playing && isSelected
            const dur = item.id === songId && decodedDuration > 0 ? decodedDuration : item.durationSec
            return (
              <div
                key={item.id}
                data-song-id={item.id}
                role="button"
                tabIndex={0}
                aria-label={`Select song ${item.name}`}
                onClick={() => selectSong(item.id)}
                onKeyDown={(event) => { if (event.key === 'Enter') selectSong(item.id) }}
                className={`rounded border px-2 py-1.5 ${isSelected ? 'border-accent bg-panel2' : 'border-line'}`}
              >
                <div className="flex items-center gap-1">
                  <span className="min-w-0 flex-1 truncate text-xs font-medium" title={item.name}>{item.name}</span>
                  <button
                    type="button"
                    aria-label={`Remove song ${item.name}`}
                    title="Remove song"
                    onClick={(event) => {
                      event.stopPropagation()
                      if (confirm(`Remove song “${item.name}” and its ${item.markers.length} marker${item.markers.length === 1 ? '' : 's'}?`)) {
                        if (playingRef.current && isSelected) stopPlayback(true)
                        useShowStore.getState().removeTimelineSong(item.id)
                        if (isSelected) { setSelectedSongId(null); setSelectedMarkerId(null) }
                      }
                    }}
                    className="rounded px-1 text-xs text-dim hover:bg-panel hover:text-text"
                  >×</button>
                </div>
                <div className="mt-0.5 text-[10px] text-dim">
                  {dur ? formatTimelineTime(dur) : '—'} · {item.bpm} BPM · {item.markers.length} cue{item.markers.length === 1 ? '' : 's'}
                </div>
                <div className="mt-1 flex gap-1">
                  <button
                    type="button"
                    aria-label={isPlaying ? `Pause ${item.name}` : `Play ${item.name}`}
                    title={isPlaying ? 'Pause' : 'Play'}
                    disabled={!item.audioPath || (item.id === songId && audioMissing)}
                    onClick={(event) => { event.stopPropagation(); if (isPlaying) pauseSong(); else playSong(item.id) }}
                    className="rounded bg-panel2 px-2 py-0.5 text-xs hover:bg-panel disabled:opacity-40"
                  >{isPlaying ? '❚❚' : '▶'}</button>
                  <button
                    type="button"
                    aria-label={`Stop ${item.name}`}
                    title="Stop"
                    onClick={(event) => { event.stopPropagation(); if (isSelected) stopPlayback(true) }}
                    className="rounded bg-panel2 px-2 py-0.5 text-xs hover:bg-panel"
                  >■</button>
                </div>
              </div>
            )
          })}
          {songs.length === 0 && (
            <div className="px-1 py-2 text-xs text-dim">No songs yet — add one to place cues on its waveform.</div>
          )}
          <button type="button" onClick={handleAddSong} className="mt-1 rounded border border-dashed border-line px-2 py-1.5 text-left text-xs text-dim hover:bg-panel2 hover:text-text">+ Add song</button>
        </div>

        {/* Waveform column. */}
        <div className="flex min-w-0 flex-1 flex-col p-2">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-xs font-semibold" title={song?.name}>{song?.name ?? 'No song selected'}</span>
            <span className="font-mono text-xs text-dim">{formatTimelineTime(playheadSec)} / {formatTimelineTime(duration)}</span>
            <label className="flex items-center gap-1 text-xs text-dim">
              BPM
              <input
                type="number"
                min={30}
                max={300}
                value={song?.bpm ?? 120}
                disabled={!song}
                aria-label="Song BPM"
                onChange={(event) => {
                  if (!song) return
                  const bpm = Math.max(30, Math.min(300, Math.round(Number(event.target.value)) || 120))
                  useShowStore.getState().updateTimelineSong(song.id, { bpm })
                }}
                className="w-14 rounded bg-panel2 px-1 py-0.5 text-center text-xs"
              />
            </label>
            <label className="flex cursor-pointer items-center gap-1 text-xs text-dim">
              <input type="checkbox" checked={snap} onChange={(event) => setSnap(event.target.checked)} className="accent-[var(--accent)]" />
              Snap to beat
            </label>
            <div className="ml-auto flex overflow-hidden rounded border border-line" role="group" aria-label="Timeline mode">
              <button
                type="button"
                aria-pressed={editMode}
                onClick={() => setTimelineMode('edit')}
                className={`px-2.5 py-1 text-xs ${editMode ? 'bg-accent font-semibold text-black' : 'bg-panel2'}`}
              >Edit</button>
              <button
                type="button"
                aria-pressed={!editMode}
                onClick={() => setTimelineMode('playback')}
                className={`px-2.5 py-1 text-xs ${!editMode ? 'bg-amber-400 font-semibold text-black' : 'bg-panel2'}`}
              >Playback</button>
            </div>
          </div>
          {!editMode && (
            <div className="mb-1 rounded bg-amber-400/15 px-2 py-0.5 text-[11px] text-amber-300">Playback mode — timeline locked. Markers cannot move and nothing can be dropped while live.</div>
          )}
          <div className="relative h-6 text-[10px] text-dim">
            {song && <span>{song.markers.length} cue{song.markers.length === 1 ? '' : 's'} · click the waveform to seek · drag a marker to move it</span>}
          </div>
          <div
            ref={wrapRef}
            data-testid="timeline-waveform"
            role="application"
            aria-label="Song waveform"
            onClick={handleWaveClick}
            onDragOver={(event) => { if (editMode && hasTimelineDrop(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }}
            onDrop={handleDrop}
            className="relative min-h-0 flex-1 cursor-crosshair overflow-hidden rounded border border-line bg-bg"
          >
            <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
            {visibleMarkers.map((marker) => {
              const color = markerColor(marker, presets)
              const left = `${(marker.timeSec / duration) * 100}%`
              return (
                <div
                  key={marker.id}
                  data-marker={marker.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Marker ${marker.cue.name} at ${formatTimelineTime(marker.timeSec)}`}
                  onClick={(event) => { event.stopPropagation(); setSelectedMarkerId(marker.id) }}
                  onKeyDown={(event) => { if (event.key === 'Enter') setSelectedMarkerId(marker.id) }}
                  onPointerDown={(event) => beginMarkerDrag(event, marker)}
                  onPointerMove={moveMarkerDrag}
                  onPointerUp={endMarkerDrag}
                  onPointerCancel={endMarkerDrag}
                  className={`absolute top-0 bottom-0 z-10 ${editMode ? 'cursor-grab' : 'cursor-pointer'}`}
                  style={{ left }}
                >
                  {/* The flag and stem are only a few pixels wide, so the
                      marker carries an invisible 12px hit strip down its
                      full height — otherwise the stem is nearly
                      ungrabbable and a drag attempt just seeks instead. */}
                  <span className="absolute top-0 bottom-0 -left-1.5 w-3" aria-hidden="true" />
                  <span
                    className={`absolute top-1 max-w-36 -translate-x-1/2 truncate whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold ${selectedMarkerId === marker.id ? 'outline outline-2 outline-white' : ''}`}
                    style={{ backgroundColor: color, color: contrastingTextColor(color) }}
                  >{marker.cue.name}</span>
                  <span className="absolute top-6 bottom-0 left-[-1px] w-0.5" style={{ backgroundColor: color }} />
                </div>
              )
            })}
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-yellow-300"
              style={{ left: `${(playheadSec / duration) * 100}%` }}
              aria-hidden="true"
            />
            {audioMissing && song?.audioPath && (
              <div className="absolute inset-x-0 bottom-1 z-30 flex justify-center">
                <button
                  type="button"
                  onClick={(event) => { event.stopPropagation(); handleLocateSong() }}
                  className="rounded bg-amber-400 px-2 py-0.5 text-[11px] font-semibold text-black"
                >Audio file missing — locate it again</button>
              </div>
            )}
            {audioError && (
              <div className="absolute inset-x-0 bottom-1 z-30 flex justify-center">
                <span className="rounded bg-red-500/20 px-2 py-0.5 text-[11px] text-red-300">{audioError}</span>
              </div>
            )}
          </div>
          <div className="mt-1 flex min-h-6 items-center gap-2 rounded border border-line bg-bg px-2 py-1 text-xs text-dim" aria-live="polite">
            {selectedMarker ? (
              <>
                <span className="min-w-0 flex-1 truncate">
                  <b className="text-text">{selectedMarker.cue.name}</b> at {formatTimelineTime(selectedMarker.timeSec)} — {cueSummary(selectedMarker.cue, presets, show?.sequences ?? [], effects)} · fade {(selectedMarker.cue.fadeMs / 1000).toFixed(1)}s
                  {activeTimelineMarker?.id === selectedMarker.id ? ' · now playing' : ''}
                </span>
                <button type="button" aria-label={`Delete marker ${selectedMarker.cue.name}`} title="Delete marker" onClick={deleteSelectedMarker} className="rounded px-1.5 text-dim hover:bg-panel hover:text-text">×</button>
              </>
            ) : (
              <span>Click a marker to see its cue. Drag a preset from the palette, a cue button or a cuelist step onto the waveform to place it — drop onto a marker to add to its cue.</span>
            )}
          </div>
        </div>
      </div>
      <audio ref={audioRef} src={audioUrl} className="hidden" onEnded={() => stopPlayback(true)} onError={() => { if (audioUrl) setAudioMissing(true) }} />
    </section>
  )
}
