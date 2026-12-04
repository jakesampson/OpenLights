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
 *  marker holds NO cue of its own — only references to the items it
 *  was dragged from (Jake, 2 Dec 2026 — Timeline v3: the marker is
 *  just a reference). Firing a marker layers its references on top
 *  of the running look, scoped to the properties they carry, until a
 *  later marker overwrites the same properties or the timeline stops.
 *  A drop on empty waveform makes a marker; a drop on an existing
 *  marker adds references to that marker.
 *
 *  Zoom (Jake, 2 Dec 2026): Shift + scroll over the waveform zooms
 *  in/out centred on the cursor; double-click the time ruler resets
 *  to fit-to-width. Zoom is session-only. Del deletes the selected
 *  marker (Edit mode only). Clicking a marker selects it and moves
 *  the playhead to its time.
 *
 *  Marker length (Jake, 2 Dec 2026): a marker may carry an optional
 *  end time — it draws as a block spanning start to end, its right
 *  edge drags to set the length (snap-to-beat applies; dragging back
 *  to the start clears it), and the playhead crossing its end turns
 *  its items off. Overlapping length-markers render in separate
 *  sub-rows. A marker with no length holds until superseded, as
 *  before.
 *
 *  Get Info inspector (Jake, 2 Dec 2026): selecting a marker opens
 *  its inspector beside the Live canvas (the same panel the
 *  cue-button / cuelist-step inspector uses) — the editing surface
 *  for the marker's references, time, length and fade.
 *
 *  Master BPM (Jake, 2 Dec 2026): playing a song sets the Live
 *  panel's master BPM to the song's BPM — the same state the master
 *  BPM control edits — so beat-synced effects run at the song's
 *  tempo. Editing the BPM while playing follows; pausing or stopping
 *  leaves it where it is until another song plays.
 *
 *  Edit / Playback mode (session-only, default Edit): Playback locks
 *  the strip — markers cannot move, drops are rejected, and the
 *  palette / Live drag sources are disabled — so nothing can be
 *  accidentally edited while playing live. Transport still works. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useShowStore } from '../stores/showStore'
import { computeWaveformColumns, formatTimelineDuration, formatTimelineTime, logScaleAmplitude, markersActiveAt, markersToFire, markerRowIndexes, snapToBeat, timeFromX, timelineDuration, clampTimelineZoom, zoomScrollLeft, TIMELINE_REF_MIME, TIMELINE_DROP_MIME, TIMELINE_ZOOM_STEP } from '@shared/timeline'
import { detectBpm, doubleBpm, halveBpm } from '@shared/bpmDetect'
import { decodeTimelineDrop, newMarkerTiming, TIMELINE_FLASH_SEC } from '../lib/timelineDrops'
import { LEGACY_PRESET_MIME, LIVE_DROP_MIME } from '../lib/liveDrops'
import { contrastingTextColor, liveControlButtonColor } from '../lib/liveButtonColor'
import { markerLabel, markerRefSummaries } from '../lib/timelineLayer'
import type { LiveControl, TimelineMarkerDef, TimelineSongDef } from '@shared/types'

const NEAR_MARKER_PX = 8

/** A marker's flag colour, the way a Live button takes its colour:
 *  a synthetic control built from the marker's resolved references —
 *  its preset refs and the first cue / step ref's cue — so the flag
 *  follows the button / step it points at. */
function markerColor(marker: TimelineMarkerDef, show: Parameters<typeof markerLabel>[1], cueLists: Parameters<typeof markerLabel>[2], presets: Parameters<typeof liveControlButtonColor>[1]): string {
  const cueRef = marker.refs.find((r) => r.kind === 'cue' || r.kind === 'step')
  const cue = cueRef?.kind === 'cue'
    ? show?.livePages?.find((p) => p.id === cueRef.pageId)?.controls.find((c) => c.id === cueRef.controlId)?.cue
    : cueRef?.kind === 'step'
      ? cueLists.find((l) => l.id === cueRef.listId)?.steps.find((s) => s.id === cueRef.stepId)?.cue
      : undefined
  const control = {
    id: marker.id,
    name: markerLabel(marker, show, cueLists),
    type: 'push',
    presetIds: marker.refs.filter((r) => r.kind === 'preset').map((r) => (r as { presetId: string }).presetId),
    cue
  } as LiveControl
  return liveControlButtonColor(control, presets) ?? '#8b9bb4'
}

export function TimelineStrip() {
  const show = useShowStore((s) => s.show)
  const presets = useShowStore((s) => s.presets)
  const cueLists = useShowStore((s) => s.cueLists)
  const songs = show?.timelines ?? []
  const timelineMode = useShowStore((s) => s.timelineMode)
  const setTimelineMode = useShowStore((s) => s.setTimelineMode)
  const timelineLayer = useShowStore((s) => s.timelineLayer)
  const fixtures = show?.fixtures ?? []

  const [selectedSongId, setSelectedSongId] = useState<string | null>(null)
  const [selectedMarkerId, setSelectedMarkerId] = useState<string | null>(null)
  const [snap, setSnap] = useState(true)
  // The length handle appears as soon as the pointer is on a marker's
  // left or right edge (the left one only for markers with a length),
  // and stays until the pointer moves well away from it.
  const [handleMarkerId, setHandleMarkerId] = useState<string | null>(null)
  const [handleLeft, setHandleLeft] = useState(0)
  const [handleSide, setHandleSide] = useState<'left' | 'right'>('right')
  const trackEdgeHover = (event: React.PointerEvent<HTMLElement>, marker: TimelineMarkerDef) => {
    if (resizeDragRef.current) return
    const container = event.currentTarget.getBoundingClientRect()
    const rect = (event.currentTarget.querySelector('[data-marker-body]') ?? event.currentTarget).getBoundingClientRect()
    const dLeft = Math.abs(event.clientX - rect.left)
    const dRight = Math.abs(event.clientX - rect.right)
    const canLeft = marker.endSec !== undefined
    const near = Math.min(canLeft ? dLeft : Infinity, dRight)
    if (near <= 8) {
      const side = canLeft && dLeft < dRight ? 'left' : 'right'
      setHandleSide(side)
      setHandleLeft((side === 'left' ? rect.left : rect.right) - container.left)
      setHandleMarkerId(marker.id)
    } else if (near > 16) setHandleMarkerId((cur) => cur === marker.id ? null : cur)
  }
  const clearEdgeHover = () => {
    if (resizeDragRef.current) return
    setHandleMarkerId(null)
  }
  const [playing, setPlaying] = useState(false)
  const [playheadSec, setPlayheadSec] = useState(0)
  const [audioUrl, setAudioUrl] = useState('')
  const [audioMissing, setAudioMissing] = useState(false)
  const [audioError, setAudioError] = useState<string | null>(null)
  // The decoded audio, mixed to mono (Jake, 2 Dec 2026 — waveform
  // rework + BPM detect): the waveform draws per-pixel min/max
  // columns from this on every draw, and the detector runs on it.
  // Kept in state (a reference — no copy) so the draw effect
  // re-runs when a song decodes, and mirrored in refs so the Detect
  // handler always reads the current buffer, not a stale closure.
  const [channelData, setChannelData] = useState<Float32Array | null>(null)
  const channelDataRef = useRef<Float32Array | null>(null)
  const channelRateRef = useRef(0)
  const [decodedDuration, setDecodedDuration] = useState(0)
  // BPM detection state (Jake, 2 Dec 2026): whether a detection is
  // running, what it last reported, and which songs already had
  // their one automatic run this session.
  const [detectingBpm, setDetectingBpm] = useState(false)
  const [bpmMessage, setBpmMessage] = useState<string | null>(null)
  const autoDetectedRef = useRef<Set<string>>(new Set())
  const [dragMarker, setDragMarker] = useState<{ id: string; timeSec: number } | null>(null)
  // Zoom (Jake, 2 Dec 2026): session-only, 1 = fit-to-width. The
  // inner waveform div is viewport × zoom wide and scrolls inside
  // the outer container when zoomed.
  const [zoom, setZoom] = useState(1)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const lastTimeRef = useRef(0)
  const firedRef = useRef<Set<string>>(new Set())
  const markersRef = useRef<TimelineMarkerDef[]>([])
  const playingRef = useRef(false)
  const markerDragRef = useRef<{ id: string; startX: number; startTime: number; moved: boolean } | null>(null)
  // A marker drag ends in a click on the marker — that click must
  // select only, not seek (see selectMarker): the drag sets this,
  // the click consumes it.
  const markerDragMovedRef = useRef(false)
  // The right-edge resize drag (Jake, 2 Dec 2026 — marker length):
  // dragMarker is the move; resizeMarker is the length being set —
  // endSec null means the edge was dragged back to the start, which
  // clears the length (back to a point marker) on release.
  const [resizeMarker, setResizeMarker] = useState<{ id: string; endSec: number | null; timeSec?: number } | null>(null)
  const resizeDragRef = useRef<{ id: string; startX: number; startEnd: number; startTime: number; side: 'left' | 'right'; moved: boolean } | null>(null)
  const markerResizeMovedRef = useRef(false)

  const song: TimelineSongDef | null = useMemo(() => {
    if (!songs.length) return null
    return songs.find((item) => item.id === selectedSongId) ?? songs[0]
  }, [songs, selectedSongId])
  const songId = song?.id ?? null
  // A Flash button's marker is always a quick flash, whatever length
  // it was stretched to (the one exception to "stays on for its length").
  const markers = useMemo(() => (song?.markers ?? []).map((m) => {
    const isFlash = m.refs.some((r) => r.kind === 'cue' && show?.livePages?.find((p) => p.id === r.pageId)?.controls.find((c) => c.id === r.controlId)?.behavior === 'flash')
    return isFlash ? { ...m, endSec: m.timeSec + TIMELINE_FLASH_SEC } : m
  }), [song, show?.livePages])
  const duration = decodedDuration > 0 ? decodedDuration : timelineDuration(song ?? { id: '', name: '', bpm: 120, markers: [] })
  const editMode = timelineMode === 'edit'
  markersRef.current = markers

  // --- zoom ----------------------------------------------------------------
  // Shift + wheel over the waveform zooms centred on the cursor (Jake,
  // 2 Dec 2026): the time under the mouse stays put. Plain wheel is
  // untouched — it scrolls the page / panel as today. React attaches
  // wheel listeners as passive, so preventDefault would fail there;
  // this is a native non-passive listener on the scroll container.
  const resetZoom = useCallback(() => {
    setZoom(1)
    if (scrollRef.current) scrollRef.current.scrollLeft = 0
  }, [])
  const handleWheel = useCallback((event: WheelEvent) => {
    if (!event.shiftKey) return
    event.preventDefault()
    const scroll = scrollRef.current
    if (!scroll || !duration) return
    const rect = scroll.getBoundingClientRect()
    const cursorX = event.clientX - rect.left
    const nextZoom = clampTimelineZoom(zoom * (event.deltaY < 0 ? TIMELINE_ZOOM_STEP : 1 / TIMELINE_ZOOM_STEP))
    if (nextZoom === zoom) return
    // The time under the cursor before the zoom: the inner content is
    // viewport × zoom wide, and time maps linearly across it.
    const timeAtCursorSec = ((scroll.scrollLeft + cursorX) / (rect.width * zoom)) * duration
    setZoom(nextZoom)
    // The new width is laid out on the next render — set the scroll
    // after it, so the point under the cursor stays put.
    requestAnimationFrame(() => {
      const s = scrollRef.current
      if (!s) return
      s.scrollLeft = zoomScrollLeft({ timeAtCursorSec, newZoom: nextZoom, viewportWidthPx: s.clientWidth, durationSec: duration, cursorXPx: cursorX })
    })
  }, [zoom, duration])
  useEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    scroll.addEventListener('wheel', handleWheel, { passive: false })
    return () => scroll.removeEventListener('wheel', handleWheel)
  }, [handleWheel])

  // Double-click the time ruler (the top 16px of the waveform) resets
  // the zoom to fit-to-width. A ruler click does not seek (see
  // handleWaveClick) — the ruler is a control strip, not waveform.
  const handleRulerDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const wrap = wrapRef.current
    if (!wrap) return
    if (event.clientY - wrap.getBoundingClientRect().top > 16) return
    resetZoom()
  }

  // --- BPM detection (Jake, 2 Dec 2026) ----------------------------------
  // A BPM Jake sets himself (typing, ×½, ×2) is his: the detected
  // flag clears. While the song is playing, the Live panel's master
  // BPM follows the edit — the song's own BPM and the master stay in
  // step, so a mid-song tempo change reaches the beat-synced
  // effects. Paused or stopped, the master stays where it is.
  const applyManualBpm = (bpm: number) => {
    if (!songId) return
    useShowStore.getState().updateTimelineSong(songId, { bpm, bpmDetected: false })
    setBpmMessage(null)
    if (playingRef.current) useShowStore.getState().setBpm(bpm)
  }

  // Run the detector on the decoded buffer (one-off, never per
  // frame). `manual` is the Detect button: it always applies a
  // confident result. The automatic run (manual = false) only
  // applies when the BPM is still the 120 default — a BPM Jake
  // already set is never overwritten by a guess. A low-confidence
  // or failed detection leaves the field alone and says so.
  const runBpmDetect = useCallback(async (manual: boolean) => {
    const data = channelDataRef.current
    const rate = channelRateRef.current
    if (!data || !rate || !songId) return
    setDetectingBpm(true)
    setBpmMessage(null)
    // Let the button state paint before the one-off analysis blocks.
    await new Promise((r) => setTimeout(r, 0))
    const result = detectBpm(data, rate)
    setDetectingBpm(false)
    if (!result) {
      setBpmMessage('Couldn\'t detect a tempo — tap or type it.')
      return
    }
    const state = useShowStore.getState()
    const current = state.show?.timelines?.find((s) => s.id === songId)
    if (!current) return
    if (!manual && current.bpm !== 120) return
    state.updateTimelineSong(songId, { bpm: result.bpm, bpmDetected: true })
    if (playingRef.current) state.setBpm(result.bpm)
  }, [songId])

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
      setChannelData(null)
      channelDataRef.current = null
      channelRateRef.current = 0
      setBpmMessage(null)
      setDecodedDuration(0)
      return
    }
    let cancelled = false
    setAudioMissing(false)
    setAudioError(null)
    setBpmMessage(null)
    void (async () => {
      if (!window.electronAPI) return
      const result = await window.electronAPI.loadAudio(song.audioPath)
      if (cancelled) return
      if (!result.success || !result.dataUrl) {
        setAudioMissing(true)
        setAudioUrl('')
        setChannelData(null)
        channelDataRef.current = null
        channelRateRef.current = 0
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
        // Mix all channels to mono: the waveform and the detector
        // both work on the mix, so a song with content on one side
        // only still reads correctly.
        const mono = new Float32Array(buffer.length)
        for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
          const data = buffer.getChannelData(ch)
          for (let i = 0; i < buffer.length; i++) mono[i] += data[i] / buffer.numberOfChannels
        }
        setChannelData(mono)
        channelDataRef.current = mono
        channelRateRef.current = buffer.sampleRate
        setDecodedDuration(buffer.duration)
        if (buffer.duration > 0 && Math.abs((song.durationSec ?? 0) - buffer.duration) > 0.5) {
          useShowStore.getState().updateTimelineSong(song.id, { durationSec: Math.round(buffer.duration * 10) / 10 })
        }
        // Automatic detection, once per song per session (Jake, 2
        // Dec 2026): the decoded buffer is already there, so the
        // tempo fills itself in for confirming — it never overwrites
        // a BPM Jake set by hand (see runBpmDetect).
        if (!autoDetectedRef.current.has(song.id)) {
          autoDetectedRef.current.add(song.id)
          void runBpmDetect(false)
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
      if (channelData) {
        // The waveform, redrawn (Jake, 2 Dec 2026 — waveform rework):
        // a continuous filled peak path, not discrete rectangles —
        // one min/max column per displayed pixel, recomputed from the
        // decoded samples on every draw, so it stays detailed when
        // zoomed in. Min AND max: the troughs between drum hits are
        // what make the dynamics readable. Amplitudes are scaled
        // logarithmically (dB): loud sections keep their internal
        // shape instead of slamming flat at the ceiling, and quiet
        // sections stay visible. Global scaling only — never
        // per-window normalisation, which would erase the loud/quiet
        // contrast the drops need.
        const columns = computeWaveformColumns(channelData, channelRateRef.current, duration, Math.max(1, Math.floor(width)))
        if (columns.length) {
          const mid = rulerH + (height - rulerH) / 2
          const halfH = ((height - rulerH) / 2) * 0.95
          ctx.fillStyle = 'rgb(99, 102, 241)'
          ctx.beginPath()
          ctx.moveTo(0, mid - logScaleAmplitude(columns[0].max) * halfH)
          for (let i = 1; i < columns.length; i++) ctx.lineTo(i, mid - logScaleAmplitude(columns[i].max) * halfH)
          for (let i = columns.length - 1; i >= 0; i--) ctx.lineTo(i, mid + logScaleAmplitude(columns[i].min) * halfH)
          ctx.closePath()
          ctx.fill()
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
  }, [channelData, duration, song?.bpm, song?.audioPath, audioMissing, zoom])

  // --- transport -----------------------------------------------------------
  const stopPlayback = () => {
    const audio = audioRef.current
    if (audio) { audio.pause(); audio.currentTime = 0 }
    setPlaying(false)
    playingRef.current = false
    setPlayheadSec(0)
    lastTimeRef.current = 0
    firedRef.current = new Set()
    // Stopping clears the whole timeline layer, so the rig returns
    // to the underlying look (Jake, 2 Dec 2026 — Timeline v3).
    useShowStore.getState().clearTimelineLayer()
  }

  const selectSong = (id: string) => {
    if (id === songId) return
    if (playingRef.current || playheadSec > 0) stopPlayback()
    resetZoom()
    setSelectedSongId(id)
    setSelectedMarkerId(null)
    useShowStore.getState().setInspectorMarker(null)
    setDragMarker(null)
  }

  const playSong = (id: string) => {
    const target = songs.find((item) => item.id === id)
    if (!target || !audioUrl || audioMissing) return
    // Playing a song sets the Live panel's master BPM to the song's
    // BPM (Jake, 2 Dec 2026) — the same state the master BPM control
    // edits, so the control's display follows and beat-synced
    // effects (chases, strobes) run at the song's tempo. Pausing or
    // stopping never reverts it; another song's play switches it.
    useShowStore.getState().setBpm(target.bpm)
    if (id !== songId) {
      stopPlayback()
      resetZoom()
      setSelectedSongId(id)
      setSelectedMarkerId(null)
    }
    const audio = audioRef.current
    if (!audio) return
    if (playheadSec <= 0 || playheadSec >= duration - 0.05) {
      // A fresh pass (Jake, 2 Dec 2026 — FIX 1): play pressed while
      // the playhead is at 0, or after reaching the end. The
      // last-checked time starts just before 0, so the crossing
      // check catches a marker sitting exactly on 0:00 on the first
      // frames — the playhead is already at 0, so it would otherwise
      // never be crossed.
      audio.currentTime = 0
      setPlayheadSec(0)
      lastTimeRef.current = -0.001
      firedRef.current = new Set()
      useShowStore.getState().clearTimelineLayer()
    } else {
      // Pause / resume mid-track: the last-checked time stays where
      // it was, and markers at or before it count as fired — so
      // resuming never re-fires a marker already passed. A
      // length-marker that already ended stays off (its span no
      // longer covers the playhead).
      audio.currentTime = playheadSec
      lastTimeRef.current = playheadSec
      firedRef.current = new Set(markersActiveAt(markersRef.current, playheadSec).map((m) => m.id))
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
      const state = useShowStore.getState()
      if (now < prev) {
        // Seeked backwards while playing: the layer rebuilds from
        // the markers whose span covers the new position — a
        // length-marker that already ended stays off, and landing
        // inside a span turns its items on — so they do not re-fire,
        // and the markers behind the playhead stay applied.
        const active = markersActiveAt(markersRef.current, now)
        firedRef.current = new Set(active.map((m) => m.id))
        if (songId) state.rebuildTimelineLayer(songId, active.map((m) => m.id), active[active.length - 1]?.fadeMs ?? 0)
      }
      for (const marker of markersToFire(markersRef.current, prev, now)) {
        if (firedRef.current.has(marker.id)) continue
        // A length-marker whose end was crossed in this same window
        // already ended — it never joins the layer (a seek that jumps
        // over its whole span does not flash it on).
        if (marker.endSec !== undefined && marker.endSec <= now) continue
        firedRef.current.add(marker.id)
        // The marker layers on top of the running look (Jake, 2 Dec
        // 2026 — Timeline v3): its references join the timeline
        // layer over the marker's own fade, and hold until a later
        // marker overwrites the same properties or the timeline stops.
        if (songId) state.applyTimelineMarker(songId, marker.id, marker.fadeMs ?? 1000)
      }
      // A length-marker that was already fired leaves the layer when
      // the playhead crosses its end — its properties fall back to
      // the underlying look (the flat layer model: no stack to reveal
      // an earlier marker beneath; that belongs to the later v4 clip
      // model). If a later marker already superseded those
      // properties, the end does nothing — the later marker's values
      // are still in the layer.
      for (const marker of markersRef.current) {
        if (marker.endSec === undefined || !firedRef.current.has(marker.id)) continue
        if (prev < marker.endSec && marker.endSec <= now) {
          firedRef.current.delete(marker.id)
          if (songId) state.expireTimelineMarker(songId, marker.id)
        }
      }
      lastTimeRef.current = now
      setPlayheadSec(now)
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing, songId])

  // Leaving the strip unmounts the <audio> element; don't leave the
  // transport stuck in a "playing" state or the layer latched when it
  // does (the Automation panel's pattern).
  useEffect(() => () => {
    playingRef.current = false
    useShowStore.getState().clearTimelineLayer()
  }, [])

  const applyLookAt = (timeSec: number) => {
    const state = useShowStore.getState()
    if (!songId) return
    const active = markersActiveAt(markersRef.current, timeSec)
    // A seek applies the look at the new position — the layer
    // rebuilds from the markers whose span covers the playhead, so a
    // dimmer-only marker behind a colour marker keeps its colour
    // underneath (and a forward seek while playing, which skips the
    // markers in between, still lands on the right look). Landing
    // inside a length-marker's span turns its items on; landing past
    // its end leaves them off.
    state.rebuildTimelineLayer(songId, active.map((m) => m.id), active[active.length - 1]?.fadeMs ?? 0)
  }

  const seekTo = (timeSec: number) => {
    const t = Math.max(0, Math.min(duration, timeSec))
    const audio = audioRef.current
    if (audio) audio.currentTime = t
    setPlayheadSec(t)
    lastTimeRef.current = t
    firedRef.current = new Set(markersActiveAt(markersRef.current, t).map((m) => m.id))
    applyLookAt(t)
  }

  // Selecting a marker opens its Get Info inspector beside the Live
  // canvas (Jake, 2 Dec 2026) — the editing surface for the marker.
  // The page-object selection is cleared first, so the inspector
  // follows the marker instead of a cue button.
  const openMarkerInspector = (markerId: string) => {
    if (!songId) return
    const state = useShowStore.getState()
    state.clearPageObjectSelection()
    state.setInspectorMarker({ songId, markerId })
  }

  // Selecting a marker moves the playhead to it (Jake, 2 Dec 2026):
  // the same as clicking the waveform at that point — a paused seek
  // applies the latest marker's look, and a playing song continues
  // from there.
  const selectMarker = (marker: TimelineMarkerDef) => {
    setSelectedMarkerId(marker.id)
    openMarkerInspector(marker.id)
    seekTo(marker.timeSec)
  }

  const handleWaveClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest('[data-marker]')) return
    if (markerDragRef.current?.moved) return
    const wrap = wrapRef.current
    if (!wrap) return
    const rect = wrap.getBoundingClientRect()
    // The time ruler (top 16px) is a control strip, not waveform:
    // a click there does not seek — double-click resets the zoom.
    if (event.clientY - rect.top <= 16) return
    let t = timeFromX(event.clientX - rect.left, rect.width, duration)
    if (snap) t = snapToBeat(t, song?.bpm ?? 120)
    seekTo(t)
  }

  // --- marker dragging -----------------------------------------------------
  const beginMarkerDrag = (event: React.PointerEvent, marker: TimelineMarkerDef) => {
    if (!editMode) { setSelectedMarkerId(marker.id); openMarkerInspector(marker.id); return }
    event.stopPropagation()
    event.preventDefault()
    markerDragRef.current = { id: marker.id, startX: event.clientX, startTime: marker.timeSec, moved: false }
    setSelectedMarkerId(marker.id)
    // A drag start is a selection too, so the inspector follows the
    // marker being moved (see selectMarker).
    openMarkerInspector(marker.id)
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
    // A drag ends in a click on the marker: that click selects only
    // and must not seek (see selectMarker), so the click consumes
    // this flag.
    markerDragMovedRef.current = true
    if (songId) useShowStore.getState().updateTimelineMarker(songId, drag.id, { timeSec: dragMarker.timeSec })
    setDragMarker(null)
  }

  // --- marker length (right-edge resize) ---------------------------------
  // Dragging a marker's right edge sets its length (Jake, 2 Dec
  // 2026): the end snaps to the beat when snap is on, and dragging
  // the edge back to the marker's start clears the length (back to a
  // point marker). A point marker's edge starts at its own time, so
  // dragging right from there creates the length.
  const beginMarkerResize = (event: React.PointerEvent, marker: TimelineMarkerDef, side: 'left' | 'right' = 'right') => {
    if (!editMode) return
    event.stopPropagation()
    event.preventDefault()
    resizeDragRef.current = { id: marker.id, startX: event.clientX, startEnd: marker.endSec ?? marker.timeSec, startTime: marker.timeSec, side, moved: false }
    setSelectedMarkerId(marker.id)
    openMarkerInspector(marker.id)
    try { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId) } catch { /* synthetic events may not own the pointer */ }
  }

  const moveMarkerResize = (event: React.PointerEvent) => {
    const drag = resizeDragRef.current
    const wrap = wrapRef.current
    if (!drag || !wrap) return
    const rect = wrap.getBoundingClientRect()
    const dx = event.clientX - drag.startX
    if (Math.abs(dx) > 2) drag.moved = true
    if (!drag.moved) return
    if (drag.side === 'left') {
      let start = drag.startTime + (dx / rect.width) * duration
      start = Math.max(0, Math.min(drag.startEnd - 0.05, start))
      if (snap) start = Math.min(drag.startEnd - 0.05, snapToBeat(start, song?.bpm ?? 120))
      setResizeMarker({ id: drag.id, timeSec: Math.max(0, start), endSec: drag.startEnd })
      return
    }
    let end = drag.startEnd + (dx / rect.width) * duration
    end = Math.max(drag.startTime, Math.min(duration, end))
    if (snap) end = snapToBeat(end, song?.bpm ?? 120)
    end = Math.max(drag.startTime, Math.min(duration, end))
    // An end at the start is a cleared length, not a zero-length
    // span — the store's updateTimelineMarker guards this too. The
    // 1ms epsilon covers snapToBeat's floating-point residue (a
    // snapped end can land at 60.00000000000001 for a 60s start).
    setResizeMarker({ id: drag.id, endSec: end <= drag.startTime + 0.001 ? null : end })
  }

  const endMarkerResize = () => {
    const drag = resizeDragRef.current
    resizeDragRef.current = null
    if (!drag || !drag.moved || !resizeMarker) { setResizeMarker(null); return }
    // A resize ends in a click on the marker: that click selects
    // only and must not seek (the move drag's flag, same pattern).
    markerResizeMovedRef.current = true
    if (songId) useShowStore.getState().updateTimelineMarker(songId, drag.id, { ...(resizeMarker.timeSec !== undefined ? { timeSec: resizeMarker.timeSec } : {}), endSec: resizeMarker.endSec ?? undefined })
    setResizeMarker(null)
  }

  // --- drops ---------------------------------------------------------------
  const hasTimelineDrop = (event: React.DragEvent) =>
    event.dataTransfer.types.includes(TIMELINE_REF_MIME) ||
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
    // A Live cue button's cue, a cuelist step's cue, a palette
    // payload, a preset-only button's own lists, or a legacy single
    // preset — decoded by the shared helper (the marker inspector's
    // contents drop uses the same one). Only NDI Ambience is still
    // not a marker content — a payload of only that drops nothing.
    const drop = decodeTimelineDrop(event)
    if (!drop) return
    const near = markerNearDrop(event)
    if (near) {
      // A drop on an existing marker adds references to its list
      // (preserves the v1 "drop onto a marker adds" behaviour).
      state.addToTimelineMarker(songId, near.id, drop.refs)
      setSelectedMarkerId(near.id)
      openMarkerInspector(near.id)
      return
    }
    // A new marker: a Live button / cuelist step reference starts
    // with the source cue's fade — the marker's own fade stays
    // separate from the cue's, as in v1. A palette drop defaults
    // to 1000ms.
    const ref = drop.sourceRef
    const fadeMs = ref?.kind === 'cue'
      ? show?.livePages?.find((p) => p.id === ref.pageId)?.controls.find((c) => c.id === ref.controlId)?.cue?.fadeMs ?? 1000
      : ref?.kind === 'step'
        ? cueLists.find((l) => l.id === ref.listId)?.steps.find((s) => s.id === ref.stepId)?.cue.fadeMs ?? 1000
        : 1000
    const flash = ref?.kind === 'cue' && show?.livePages?.find((p) => p.id === ref.pageId)?.controls.find((c) => c.id === ref.controlId)?.behavior === 'flash'
    const timing = newMarkerTiming(fadeMs, t, flash)
    const markerId = ref
      ? state.addTimelineMarkerFromRef(songId, t, ref, timing.fadeMs)
      : state.addTimelineMarkerFromDrop(songId, t, drop.refs, timing.fadeMs)
    if (markerId && timing.endSec !== undefined) state.updateTimelineMarker(songId, markerId, { endSec: timing.endSec })
    if (markerId) { setSelectedMarkerId(markerId); openMarkerInspector(markerId) }
  }

  // --- add / locate / remove ----------------------------------------------
  const handleAddSong = () => {
    if (!window.electronAPI) return
    void window.electronAPI.loadAudio().then((result) => {
      if (!result.success || result.canceled || !result.path) return
      const id = useShowStore.getState().addTimelineSong(result.name ?? 'Untitled song', result.path, 120)
      setSelectedSongId(id)
      setSelectedMarkerId(null)
      useShowStore.getState().setInspectorMarker(null)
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
    // Deleting a marker that has already fired removes its layer
    // entries, and the values fall back to the underlying look for
    // its properties (the store handles the layer part).
    useShowStore.getState().removeTimelineMarker(songId, selectedMarkerId)
    setSelectedMarkerId(null)
    useShowStore.getState().setInspectorMarker(null)
  }

  // The app's global Space (Go) lands here while the strip is open, even
  // when focus is elsewhere (e.g. on the header Blind button): Space
  // plays / pauses the song instead of firing the cuelist's next cue.
  useEffect(() => {
    const onGo = (event: Event) => {
      event.preventDefault()
      if (!songId || !audioUrl || audioMissing) return
      if (playingRef.current) pauseSong()
      else playSong(songId)
    }
    window.addEventListener('openlights-timeline-go', onGo)
    return () => window.removeEventListener('openlights-timeline-go', onGo)
  })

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
      // Del deletes the selected marker (Jake, 2 Dec 2026) — Edit
      // mode only: in Playback mode the strip is locked, so Del does
      // nothing there. No confirmation — a marker is cheap to
      // recreate by dragging again. The input guard above already
      // keeps Del from firing while a text field is focused.
      if (!editMode) return
      event.preventDefault()
      event.stopPropagation()
      deleteSelectedMarker()
    }
  }

  const selectedMarker = markers.find((m) => m.id === selectedMarkerId)
  // The in-flight drag positions (move and length-resize) apply on
  // top of the stored markers, so the marker, its row and its block
  // preview live while dragging.
  const visibleMarkers = markers.map((m) => {
    let out = m
    if (dragMarker?.id === m.id) out = { ...out, timeSec: dragMarker.timeSec }
    if (resizeMarker?.id === m.id) out = { ...out, ...(resizeMarker.timeSec !== undefined ? { timeSec: resizeMarker.timeSec } : {}), endSec: resizeMarker.endSec ?? undefined }
    return out
  })
  // Overlapping length-markers render in separate sub-rows (Jake, 2
  // Dec 2026): one row per overlapping span, like calendar events.
  // A row is 24px — the flag / block (18px) plus a short stem tick.
  const markerRows = useMemo(() => markerRowIndexes(visibleMarkers), [visibleMarkers])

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
                        if (playingRef.current && isSelected) stopPlayback()
                        useShowStore.getState().removeTimelineSong(item.id)
                        if (isSelected) { setSelectedSongId(null); setSelectedMarkerId(null); useShowStore.getState().setInspectorMarker(null) }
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
                    onClick={(event) => { event.stopPropagation(); if (isSelected) stopPlayback() }}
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
            <span className="flex items-center gap-1 text-xs text-dim">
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
                  // A hand edit clears the detected flag (see
                  // applyManualBpm) — the value is Jake's now.
                  applyManualBpm(bpm)
                }}
                className="w-14 rounded bg-panel2 px-1 py-0.5 text-center text-xs"
              />
              {/* Detect (Jake, 2 Dec 2026): estimate the tempo from
                  the audio. Runs automatically when a song is added;
                  this button re-runs it. The ×½ / ×2 buttons correct
                  the classic octave error (56 or 226 for a 113 song)
                  in one tap. */}
              <button
                type="button"
                aria-label="Detect BPM from the audio"
                title="Detect the tempo from the audio"
                disabled={!song || !channelData || detectingBpm}
                onClick={() => void runBpmDetect(true)}
                className="rounded bg-panel2 px-1.5 py-0.5 text-xs hover:bg-panel disabled:opacity-40"
              >{detectingBpm ? 'Detecting…' : 'Detect'}</button>
              <button
                type="button"
                aria-label="Halve BPM"
                title="Halve the BPM — correct an octave-high detection"
                disabled={!song}
                onClick={() => { if (song) applyManualBpm(halveBpm(song.bpm)) }}
                className="rounded bg-panel2 px-1.5 py-0.5 text-xs hover:bg-panel disabled:opacity-40"
              >×½</button>
              <button
                type="button"
                aria-label="Double BPM"
                title="Double the BPM — correct an octave-low detection"
                disabled={!song}
                onClick={() => { if (song) applyManualBpm(doubleBpm(song.bpm)) }}
                className="rounded bg-panel2 px-1.5 py-0.5 text-xs hover:bg-panel disabled:opacity-40"
              >×2</button>
              {song?.bpmDetected && (
                <span
                  className="rounded bg-accent/20 px-1 py-0.5 text-[10px] font-semibold text-accent"
                  title="This BPM was detected from the audio — confirm it, halve/double it, or type your own"
                >Detected</span>
              )}
            </span>
            {bpmMessage && <span className="text-xs text-amber-300" role="status">{bpmMessage}</span>}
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
            {song && <span>{song.markers.length} cue{song.markers.length === 1 ? '' : 's'} · click the waveform to seek · click a marker to jump to it · drag a marker to move it · Shift + scroll to zoom · double-click the ruler to reset the zoom</span>}
          </div>
          <div
            ref={scrollRef}
            className="relative min-h-0 flex-1 overflow-x-auto overflow-y-hidden rounded border border-line bg-bg"
          >
          <div
            ref={wrapRef}
            data-testid="timeline-waveform"
            role="application"
            aria-label="Song waveform"
            onClick={handleWaveClick}
            onDoubleClick={handleRulerDoubleClick}
            onDragOver={(event) => { if (editMode && hasTimelineDrop(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy' } }}
            onDrop={handleDrop}
            className="relative h-full cursor-crosshair"
            style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
          >
            <canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
            {visibleMarkers.map((marker) => {
              const color = markerColor(marker, show, cueLists, presets)
              const left = `${(marker.timeSec / duration) * 100}%`
              const label = markerLabel(marker, show, cueLists)
              const row = markerRows.get(marker.id) ?? 0
              const isLength = marker.endSec !== undefined
              // A length-marker spans start to end; a point marker is
              // a 12px-wide container centred on its time, so its
              // right edge sits just past the flag for the resize
              // handle to grab.
              const width = marker.endSec !== undefined ? `${((marker.endSec - marker.timeSec) / duration) * 100}%` : 12
              return (
                <div
                  key={marker.id}
                  data-marker={marker.id}
                  role="button"
                  tabIndex={0}
                  aria-label={`Marker ${label} at ${formatTimelineTime(marker.timeSec)}${marker.endSec !== undefined ? `, ${formatTimelineDuration(marker.endSec - marker.timeSec)} long` : ''}`}
                  onClick={(event) => {
                    event.stopPropagation()
                    // A drag ends in a click: select only, do not seek.
                    if (markerDragMovedRef.current) { markerDragMovedRef.current = false; setSelectedMarkerId(marker.id); return }
                    if (markerResizeMovedRef.current) { markerResizeMovedRef.current = false; setSelectedMarkerId(marker.id); return }
                    selectMarker(marker)
                  }}
                  onKeyDown={(event) => { if (event.key === 'Enter') selectMarker(marker) }}
                  onPointerDown={(event) => beginMarkerDrag(event, marker)}
                  onPointerMove={(event) => { moveMarkerDrag(event); trackEdgeHover(event, marker) }}
                  onPointerLeave={clearEdgeHover}
                  onPointerUp={endMarkerDrag}
                  onPointerCancel={endMarkerDrag}
                  className={`absolute z-10 ${editMode ? 'cursor-grab' : 'cursor-pointer'}`}
                  style={{ left, width, top: 1 + row * 24, height: 24, marginLeft: 0 }}
                >
                  {/* The flag / block is only a few pixels wide, so the
                      marker carries an invisible 12px hit strip down
                      its full height — otherwise it is nearly
                      ungrabbable and a drag attempt just seeks
                      instead. */}
                  <span className="absolute top-0 bottom-0 -left-1.5 w-3" aria-hidden="true" />
                  {isLength ? (
                    // A length-marker draws as a block spanning start
                    // to end, the label inside it — not just a flag.
                    <span
                      data-marker-body
                      className={`absolute left-0 top-0 h-[18px] w-full truncate rounded px-1 text-[10px] font-semibold leading-[18px] ${selectedMarkerId === marker.id ? 'outline outline-2 outline-white' : ''}`}
                      style={{ backgroundColor: color, color: contrastingTextColor(color) }}
                    >{label}</span>
                  ) : null}
                  {isLength && <span className="absolute left-0 top-[18px] h-[6px] w-1 rounded-b" style={{ backgroundColor: color }} />}
                  {isLength ? null : (
                    <>
                      <span
                        data-marker-body
                        className={`absolute left-0 top-0 max-w-36 truncate whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-semibold ${selectedMarkerId === marker.id ? 'outline outline-2 outline-white' : ''}`}
                        style={{ backgroundColor: color, color: contrastingTextColor(color) }}
                      >{label}</span>
                      <span className="absolute left-0 top-[18px] h-[6px] w-1 rounded-b" style={{ backgroundColor: color }} />
                    </>
                  )}
                  {/* Right-edge grab handle (Edit mode only): drag it
                      to set the length. A point marker needs one too,
                      so the length can be set at all — it sits just
                      past the flag, at the container's right edge. */}
                  {editMode && handleMarkerId === marker.id && (
                    <span
                      aria-label={`Set length for marker ${label}`}
                      title="Drag to set a length"
                      onPointerDown={(event) => beginMarkerResize(event, marker, handleSide)}
                      onPointerMove={moveMarkerResize}
                      onPointerUp={endMarkerResize}
                      onPointerCancel={endMarkerResize}
                      className={`absolute top-0 bottom-0 z-20 w-2 cursor-ew-resize rounded`}
                      style={{ left: handleLeft - 4, backgroundColor: color, border: '1px solid rgba(255,255,255,0.6)' }}
                    />
                  )}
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
          </div>
          <div className="mt-1 flex min-h-6 flex-wrap items-center gap-2 rounded border border-line bg-bg px-2 py-1 text-xs text-dim" aria-live="polite">
            {selectedMarker ? (
              <>
                <span className="min-w-0 flex-1 truncate">
                  <b className="text-text">{markerLabel(selectedMarker, show, cueLists)}</b> at {formatTimelineTime(selectedMarker.timeSec)}{selectedMarker.endSec !== undefined ? ` · ${formatTimelineDuration(selectedMarker.endSec - selectedMarker.timeSec)}` : ''} · fade {((selectedMarker.fadeMs ?? 1000) / 1000).toFixed(1)}s
                  {timelineLayer.songId === songId && timelineLayer.firedMarkerIds.includes(selectedMarker.id) ? ' · now playing' : ''}
                </span>
                {/* The marker's references, resolved live — each chip
                    removes just that reference; a marker left with
                    none is removed with it. */}
                {markerRefSummaries(selectedMarker, show, cueLists).map((summary) => (
                  <span key={summary.key} className="inline-flex shrink-0 items-center gap-0.5 rounded bg-panel2 px-1.5 py-0.5 text-[11px] text-text">
                    {summary.label}
                    <button
                      type="button"
                      aria-label={`Remove ${summary.label} from marker`}
                      title={`Remove ${summary.label}`}
                      onClick={() => { if (songId) useShowStore.getState().removeTimelineMarkerRef(songId, selectedMarker.id, summary.ref) }}
                      className="rounded px-0.5 text-dim hover:bg-panel hover:text-text"
                    >×</button>
                  </span>
                ))}
                <button type="button" aria-label={`Delete marker ${markerLabel(selectedMarker, show, cueLists)}`} title="Delete marker" onClick={deleteSelectedMarker} className="shrink-0 rounded px-1.5 text-dim hover:bg-panel hover:text-text">×</button>
              </>
            ) : (
              <span>Click a marker to see what it references. Drag a preset from the palette, a cue button or a cuelist step onto the waveform to place it — drop onto a marker to add to it.</span>
            )}
          </div>
        </div>
      </div>
      <audio ref={audioRef} src={audioUrl} className="hidden" onEnded={() => stopPlayback()} onError={() => { if (audioUrl) setAudioMissing(true) }} />
    </section>
  )
}
