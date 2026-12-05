import { BUILTIN_PROFILES } from './fixtureProfiles'
export type FixtureType =
  | 'par'
  | 'led-wash'
  | 'moving-head'
  | 'dimmer'
  | 'generic-led'
  | 'pixel-bar-17ch'
  | 'rgba-4ch'
  | 'rgbw-4ch'

export interface FixtureDef {
  universe?: number
  notes?: string
  disabled?: boolean
  /** Hide the virtual light beam in the Preview (LightKey Fixture Options,
   *  Guide p.62; wizard Build Your Preview step, video 04:45). The fixture
   *  still outputs DMX — only the drawn beam is hidden. */
  hideBeam?: boolean
  /** Ignore the Master Dimmer for this fixture (LightKey Fixture Options,
   *  Guide p.62; wizard Build Your Preview step, video 04:45). The master
   *  fader never scales this fixture's output. */
  ignoreMasterDimmer?: boolean
  /** Reverse the cell (beam) order in the OUTPUT for a fixture hung
   *  upside down (Jake, 1 Dec 2026 — OpenLights' own addition; LightKey
   *  has no per-fixture cell-order reversal): the cells' values swap
   *  end to end — cell 1 receives what cell N would have received — so
   *  a left-to-right chase runs left to right on the physical rig too.
   *  Output-only: the Preview is unchanged, because it reads the sent
   *  frame back through the same channel map (fixtureChannelMap).
   *  Absent = normal order. Only meaningful for multi-beam fixtures. */
  reverseCellOrder?: boolean
  /** Minimum/maximum dimmer (LightKey Fixture Options, Guide p.62): the
   *  dimmer values sent when the fixture's Dimmer is Off / Full. Applied
   *  at the DMX output only — the Preview beam is unaffected in LightKey,
   *  but OpenLights' Preview reads the sent frame, so the limit shows
   *  there too (see NOTES.md). Absent = 0 / 255. */
  minDimmer?: number
  maxDimmer?: number
  /** LED strip icon shape (LightKey Guide p.56 — line or ring, chosen
   *  in the Inspector; only applies to LED strip fixtures). */
  ledIconShape?: 'line' | 'ring'
  propertyOrder?: string[]
  hiddenProperties?: string[]
  defaultValues?: Record<string, number>
  profileId?: string
  modeId?: string
  profile?: FixtureProfile
  /** Beam-direction calibration (Piece 4, LightKey Guide pp.58–60) —
   *  home direction, rotation flip, pan/tilt limits and perspective.
   *  Absent = uncalibrated; every field optional, defaulted in
   *  lib/calibration.ts. */
  calibration?: FixtureCalibration
  id: string
  name: string
  /** Short name (≤4 chars) shown in the Preview; the full name stays for lists and panels (Guide p.30). */
  shortName?: string
  /** External reference, LightKey's "Ext. reference" field on the Patching tab of the patch dialog. */
  extReference?: string
  /** Count > 1: that many Preview icons of this fixture, sharing one DMX address and properties (Guide p.30) — but each icon is its own placeable instance with its own position (see previewPositions). */
  count?: number
  /** Chosen LED count for a flexible strip/matrix mode (Guide p.29, FLEX); undefined means the mode default. */
  ledCount?: number
  type: FixtureType
  channelStart: number // 1-based DMX channel
  channels: number
  group?: string
  /** z = depth towards the audience (metres in the 3D Preview; absent = 0, the truss line). */
  previewPosition?: { x: number; y: number; z?: number }
  /** Per-instance Preview positions, index i = instance i of a Count
   * fixture; instance 0 falls back to previewPosition when absent. A
   * fixture patched before per-instance positions existed has neither
   * and falls back to the legacy fan-out (see previewLayout). */
  previewPositions?: { x: number; y: number; z?: number }[]
  inStorage?: boolean
  iconSize?: number
  namePosition?: 'above' | 'below' | 'hidden'
  /** Preview beam artwork (LightKey Fixture Options, Guide p.62, and
   *  Beam Color…, p.61): direction is the home direction; color is the
   *  virtual beam colour for a fixture with a fixed colour and no DMX
   *  colour control; beamAngle is the beam width in degrees (empty =
   *  the default cone). None of these change transmitted DMX. */
  previewBeam?: { direction: number | 'auto'; color?: string; beamAngle?: number; /** 3D beam length in world units; absent = reach the surface it points at. */ beamLength?: number }
  /** Resting beam direction in the 3D Preview (unit vector; x across the stage, y up, z towards the audience). Absent = derived from the 2D Beam Direction. Pan/tilt then swing the beam from it. Preview only — never changes DMX. */
  aim3d?: { x: number; y: number; z: number }
  rotation?: number
}

export interface CueDef {
  fans?: FanDef[]
  id: string
  name: string
  /** Presets this cue is built from, in the order they apply — where two
   *  presets define the same fixture property, the later one wins
   *  (LightKey Guide ch.11, "Edit cue contents", p.199). Editing a preset
   *  updates every cue that references it: values are resolved by
   *  reference at read time (see shared/cueResolution.ts), never copied. */
  presetIds?: string[]
  /** Sequences that run while this cue is active. */
  sequenceIds?: string[]
  /** Effects that start while this cue is active (Jake, 2 Dec 2026 —
   *  Timeline/Cue v2: effects as cue contents — a cue can hold an
   *  effect as well as still values, e.g. a strobing dimmer effect
   *  plus a static red colour. References to project-level effects by
   *  id; firing the cue starts them, deactivating it stops them, and
   *  deleting an effect strips it from every cue. Inside the cue the
   *  effect owns the channels it animates — the cue's static values
   *  for those channels are ignored (see lib/effectOwnership).
   *  Absent = no effects. */
  effectIds?: string[]
  /** Ad-hoc properties — the cue's own values (LightKey's "Ad hoc
   *  properties" item, Guide ch.11 p.201): fixture properties with no
   *  preset, or properties the operator set on the cue itself. Applied
   *  last when the cue resolves, so they win over any preset. The Design
   *  panel, fanning and colour writes all target this layer. */
  fixtureValues: Record<string, Record<string, number>> // fixtureId -> attribute -> value (0-255)
  fadeMs: number
  blackout?: boolean
}

export type PresetCategory = 'intensity' | 'color' | 'position' | 'other'
export interface PresetDef {
  fans?: FanDef[]
  id: string
  name: string
  category: PresetCategory
  fixtureValues: Record<string, Record<string, number>>
}

export interface FanDef {
  id: string
  attribute: string
  fixtureIds: string[]
  mode: 'linear' | 'centre' | 'reverse'
  order: 'selection' | 'left-right' | 'right-left' | 'top-bottom' | 'bottom-top' | 'name' | 'address'
  start: number
  end: number
  /** When set, the fan distributes over these beams (cells) in listed
   *  order instead of over fixtures — LightKey Guide §8 p.119: the
   *  Fanning HUD "offers beams vs fixtures" for multi-beam fixtures.
   *  Unset (the default) fans across fixtures as before. */
  beams?: { fixtureId: string; beamId: string }[]
  // Colour fans (attribute 'color', LightKey Guide §8 + "How to Use
  // Fanning" video): the fanned value is a colour, not a number — the
  // endpoints and any intermediate anchors carry hex colours, and the
  // numeric start/end are unused. Anchor entries carry `color` instead
  // of a numeric value for colour fans.
  startColor?: string
  endColor?: string
  considerSpacing?: boolean
  anchors?: { index: number; value: number; color?: string }[]
}

export interface SequenceStep {
  beats?: number
  id: string
  name: string
  fixtureValues: Record<string, Record<string, number>>
  presetIds: string[]
  fans?: FanDef[]
  fadeMs: number
  holdMs: number
}
export interface SequenceDef {
  timeScale?: number
  repeatCount?: number
  freezeOnCompletion?: boolean
  id: string
  name: string
  steps: SequenceStep[]
  order: 'forward' | 'backward' | 'bounce' | 'random'
  loop: boolean
  timing: 'manual' | 'beat'
  stepsPerBeat: number
}

export interface AutomationPoint {
  t: number // seconds from song start
  v: number // 0-255
}

export type MidiTargetType = 'cue' | 'preset' | 'sequence' | 'live-cue' | 'blackout' | 'blind' | 'freeze' | 'cue-next' | 'cue-prev' | 'tap-tempo' | 'master'

export interface MidiMapping {
  id: string
  targetType: MidiTargetType
  /** Cue id / cue list id, null for blackout & master. A 'cue' target
   *  is the id of the INLINE cue in the button or cuelist step that
   *  holds it (Jake, 27 Nov 2026 — there is no shared cue any more, so
   *  a mapping addresses one holder's copy; a cue copied into several
   *  holders is a separate cue in each, and the mapping fires the one
   *  copy it names. The migration remaps an old cue target onto the
   *  first copy; re-pointing it at a different copy is a MIDI-panel
   *  action). */
  targetId: string | null // cue id / cue list id, null for blackout & master
  midiType: 'noteon' | 'noteoff' | 'cc'
  trigger?: 'press' | 'release' | 'value'
  channel: number // 1-16
  number: number // note / CC number 0-127
  name?: string
}

export interface AutomationDef {
  id: string
  name: string
  fixtureId: string
  attribute: string // e.g. 'intensity', 'red', 'pan', 'tilt', 'strobe'
  points: AutomationPoint[]
}

export interface CueStepDef {
  id: string
  /** The cue this step holds (Jake, 27 Nov 2026 — cues live only inside
   *  the button or cuelist step that holds them; there is no shared cue
   *  object any more). The step's cue is a full, separate copy: editing
   *  it changes nothing anywhere else, and deleting the step deletes
   *  the cue with it.
   *
   *  The cue is nested, not merged into the step, because the step's
   *  fade and the cue's fade genuinely differ: `fadeMs` below is the
   *  fade the LIST uses when it transitions into this step (goToCue /
   *  cueNext / cuePrev, and the cuelist Fade column), while `cue.fadeMs`
   *  is the fade the cue itself uses when it is activated on its own
   *  (activateCue / deactivateCue). The Demo Show proves it — "Warm
   *  Welcome" carries cue fade 1200ms and step fade 1500ms. Merging
   *  would have silently dropped one of the two. */
  cue: CueDef
  /** The fade the cuelist uses when transitioning INTO this step
   *  (Guide ch.11, p.219). Distinct from cue.fadeMs — see `cue`. */
  fadeMs: number
  holdMs: number // time to wait before auto-advancing
  groupId?: string
  /** Unchecked in the cuelist (the ✓ left of the step name): the cue is
   *  skipped during playback (Guide ch.11, p.218 — "If the checkbox to
   *  the left of a cue's name is not selected, the cue is skipped").
   *  Absent = enabled. A direct jump (double-click / Activate) still
   *  lands on a disabled cue; only sequential advance skips it. */
  disabled?: boolean
  /** Modifiers selected for this cue as played in this list (the cue
   *  inspector's Modifiers checklist, Jake's screenshots 5.22.04 /
   *  5.22.06) — stored on the step, like a button's modifiers live on
   *  the button, not on the shared cue. */
  selectedModifiers?: string[]
  /** Which aspects the Speed modifier affects for this cue (Guide
   *  ch.11, pp.206–207). Absent = every applicable aspect. */
  speedModifierOptions?: string[]
  /** "Exclude from Live Triggers" for this cue in this list. */
  excludeFromLiveTriggers?: boolean
}

/** A cue group inside a cuelist (Guide ch.11, p.192): cues organised
 *  in groups "for a better overview", collapsible, nestable, with no
 *  effect on playback order. Groups are named rows in the widget; the
 *  steps they contain carry the group id. */
export interface CueListGroupDef {
  id: string
  name: string
  parentId?: string
  /** Where an empty group's header sits: the step it was inserted
   *  below (null = the top of the list, undefined = the end). A group
   *  with member steps anchors before its first member instead. */
  afterStepId?: string | null
}

/** A song on the Timeline (Jake, 2 Dec 2026): an audio file reference
 *  plus the markers that fire cues from its playhead. The audio bytes
 *  are never stored in the show file — only the path, so a song whose
 *  file moved still keeps its markers and shows "audio file missing".
 *  `durationSec` is cached from the decoded file when it was last
 *  loaded; the waveform falls back to the markers' span when it is
 *  unknown. */
export interface TimelineSongDef {
  id: string
  name: string
  /** Filesystem path to the audio file (mp3/wav/m4a/mp4 — whatever
   *  Chromium's decoder accepts). Absent = no file picked yet. */
  audioPath?: string
  /** Beats per minute, for the beat grid and snap-to-beat. */
  bpm: number
  /** True when the BPM came from the Detect button / auto-detection
   *  (Jake, 2 Dec 2026): the strip shows a "Detected" tag, and any
   *  hand edit (typing, ×½, ×2) clears it again. */
  bpmDetected?: boolean
  /** Cached decoded length in seconds (see above). */
  durationSec?: number
  /** Automatically start the next playable song when this track ends. */
  autoPlayNext?: boolean
  markers: TimelineMarkerDef[]
}

/** One thing a Timeline marker triggers (Jake, 2 Dec 2026 — Timeline
 *  v3: the marker is JUST a reference, "just triggering those
 *  referenced items on or off"). A marker holds no cue of its own —
 *  only references to the original items, so there is exactly one copy
 *  of each cue / preset / effect / sequence, and editing the source is
 *  automatically what the marker fires. Deleting a referenced item
 *  removes that reference from the marker; a marker left with no
 *  references is removed (it is only a pointer — nothing to trigger).
 *  A 'cue' ref is a Live button's inline cue; a 'step' ref is a
 *  cuelist step's inline cue. */
export type TimelineRef =
  | { kind: 'preset'; presetId: string }
  | { kind: 'effect'; effectId: string }
  | { kind: 'sequence'; sequenceId: string }
  | { kind: 'cue'; pageId: string; controlId: string }
  | { kind: 'step'; listId: string; stepId: string }

/** One reference on the Timeline, at an exact time in the song (Jake,
 *  2 Dec 2026): a marker is a list of references to the items it
 *  triggers — palette presets / effects / sequences, a Live button's
 *  cue, or a cuelist step's cue. `fadeMs` is the marker's OWN fade
 *  (the transition into it when the playhead reaches it); it stays
 *  marker-level and never writes back to any cue (v1 rule, kept).
 *  Firing resolves each reference live from the source, then applies
 *  the contents as a priority layer on top of the running look (v3
 *  layering) — the marker never replaces the look. Dropping more
 *  items onto a marker adds references to its list. */
export interface TimelineMarkerDef {
  id: string
  /** Seconds from the start of the song. */
  timeSec: number
  /** The marker's own fade, in ms (see above). */
  fadeMs: number
  /** Optional end time, in seconds (Jake, 2 Dec 2026 — marker
   *  length): a marker with a length turns its referenced items off
   *  when the playhead reaches its end, and draws as a block spanning
   *  start to end. Absent = a point marker, whose items hold until a
   *  later marker supersedes them or the timeline stops. */
  endSec?: number
  refs: TimelineRef[]
}

export interface CueListDef {
  id: string
  name: string
  steps: CueStepDef[]
  loop?: boolean
  /** Cue groups in this list (see CueListGroupDef). */
  groups?: CueListGroupDef[]
  /** The cuelist's priority (Guide ch.11, p.190 — "Like buttons and
   *  frames, cuelists have a priority", set in the cuelist inspector).
   *  1–9, default 5 (Normal). */
  priority?: number
  /** Show the per-row + / − buttons that add and remove cues (Guide
   *  ch.11, p.190 — "+ – buttons: Deselect to hide the buttons for
   *  adding and removing cues in each row"). Default true. */
  showStepButtons?: boolean
  /** Show the Xfade slider for manual crossfades (Guide ch.11, p.190 —
   *  "Xfade slider: Deselect to hide the slider for manual
   *  crossfades"). Default true. */
  showXfade?: boolean
  /** Two text sizes for the cuelist (Guide ch.11, p.190). */
  textSize?: 'normal' | 'large'
}

export type EffectWaveform = 'sine' | 'triangle' | 'square' | 'saw' | 'random' | 'cosine' | 'pulse' | 'smooth'

/** LightKey Guide ch.10, pp.146-175: the three kinds of effects. */
export type EffectKind = 'pattern' | 'curve' | 'movement'

export type PatternEffect = 'chase' | 'scanner' | 'yo-yo' | 'fill' | 'rain' | 'meteor' | 'sparkle' | 'twinkle' | 'fire' | 'jellyfish' | 'snakes'

/** One sample of a pattern effect (Guide p.153): an intensity value (0-100%) or a color. */
export interface EffectSample {
  id: string
  /** Intensity sample, 0-100. */
  value?: number
  /** Color sample, hex RGB (e.g. '#ff0000'). */
  color?: string
}

/** One control point of a drawable curve effect (Guide pp.161-164): x is time 0-1 across the
 *  effect duration, y is the property value 0-1. */
export interface CurveControlPoint {
  id: string
  x: number
  y: number
}

/** One component curve of a curve effect (Guide p.161): Color has one curve per color-model
 *  component, Position has pan and tilt curves, other properties have a single curve. */
export interface CurveComponent {
  component: string
  points: CurveControlPoint[]
  /** Segment i (between point i and point i+1) is curved when true, straight when false. */
  curvedSegments: boolean[]
}

/** A movement path (Guide pp.165-171): two or more control points in normalized pan/tilt
 *  coordinates (-1..1). Paths are stored independently of effects so they can be reused.
 *  Built-in paths are Circle, Figure Eight and Line; editing a built-in path duplicates it. */
export interface MovementPathDef {
  id: string
  name: string
  builtIn?: boolean
  type: 'smooth' | 'line' | 'points'
  points: { pan: number; tilt: number }[]
}

/** LightKey Guide ch.10, p.150: timing modes for effects. */
export type EffectTimingMode = 'fixed' | 'beat' | 'random'

/** LightKey Guide ch.10, pp.151-152: fixture (pixel) order for an effect. */
export type EffectFixtureOrder =
  | 'forward' | 'reverse' | 'random' | 'custom'
  | 'left-right' | 'right-left' | 'top-bottom' | 'bottom-top'
  | 'short-name-asc' | 'short-name-desc' | 'address-asc' | 'address-desc'
  | 'random-fixed' | 'random-variable' | 'custom-direction'

export interface EffectDef {
  id: string
  name: string
  fixtureIds: string[] // empty = no fixtures (the effect runs on nothing); old shows are migrated on load, expanding an empty list to every fixture (Jake, 27 Nov 2026)
  attribute: string // e.g. 'intensity', 'pan', 'tilt', 'red'
  waveform: EffectWaveform
  speed: number // cycles per beat when synced, cycles per second otherwise
  syncToBpm: boolean
  size: number // depth, 0-255
  offset: number // centre value, 0-255
  /** Guide ch.10: the kind of effect. Absent = 'curve' (the legacy waveform model). */
  kind?: EffectKind
  /** Pattern effects: which pattern (Guide pp.154-160). */
  pattern?: PatternEffect
  /** Pattern effects: the samples (Guide p.153). Samples[0] is the background. */
  samples?: EffectSample[]
  /** Pattern effects, Guide pp.154-160 — all optional, per-pattern. */
  stepsPerValue?: number
  /** Manual timing, percent of the effect duration (Guide pp.154-166). */
  phase?: number
  /** Time offset between consecutive pixels, percent of the sample duration (Guide pp.154-166). */
  timeOffset?: number
  /** Delay between consecutive pixels, percent of the sample duration (Guide pp.154-155). */
  delay?: number
  /** Chase smoothness, 0-100 (Guide p.155): blends between consecutive samples. */
  smoothness?: number
  /** Scanner/Rain/Meteor/Snakes length in pixels (Guide pp.156-160). */
  length?: number
  /** Scanner overshoot in pixels (Guide p.156). */
  overshoot?: number
  /** Scanner/Rain/Sparkle/Jellyfish/Snakes fringe, 0-100 (Guide pp.156-160). */
  fringe?: number
  /** Scanner/Rain/Sparkle/Snakes noise (Guide pp.156-160). */
  noise?: number
  /** Yo-yo center, 0-100 (Guide p.157): ratio between filling and clearing. */
  center?: number
  /** Yo-yo steepness, 0-100 (Guide p.157): pacing of the pattern. */
  steepness?: number
  /** Rain/Meteor/Snakes distance in pixels (Guide pp.157-160). */
  distance?: number
  /** Meteor trail (Guide p.158; Jake's LightKey screenshot, 9.34.46 pm, shows
   *  "Trail 60%"): the length of the meteor's trail, as a percent of the
   *  pixel count. The guide gives no unit — the percent's reference is an
   *  interpretation to confirm against LightKey. */
  trail?: number
  /** Meteor/Sparkle/Jellyfish: use samples (except background) as a palette (Guide pp.158-160). */
  usePalette?: boolean
  /** Sparkle interval in seconds (Guide p.159). */
  interval?: number
  /** Sparkle lifetime in seconds (Guide p.159). */
  lifetime?: number
  /** Twinkle palette cycle speed multiplier (1 = normal). */
  twinkleSpeed?: number
  /** Twinkle Star's one-time fade-in duration, in milliseconds. */
  twinkleFadeInMs?: number
  /** Fire speed (Guide p.160): a multiplier, 1 = normal speed. The
   *  editor shows it as LightKey's percentage (50% = 1). */
  fireSpeed?: number
  /** Fire sparking: how fast a flame cools down (Guide p.160). */
  sparking?: number
  /** Fire cooling: how often a new spark ignites (Guide p.160). */
  cooling?: number
  /** Jellyfish count: max jellyfish visible at a time (Guide p.160). */
  jellyfishCount?: number
  /** Jellyfish size (Guide p.160). */
  jellyfishSize?: number
  /** Jellyfish speed (Guide p.160): how fast the jellyfish move. A
   *  multiplier, 1 = normal speed (shown as 50% in the editor, as for
   *  fireSpeed). Stored separately from fireSpeed, which the runtime
   *  used to share for all three (fire/jellyfish/snakes) — older
   *  effects fall back to it. */
  jellyfishSpeed?: number
  /** Snakes length range (Guide p.160): [min, max] pixels. */
  lengthRange?: [number, number]
  /** Snakes distance range (Guide p.160): [min, max] pixels. */
  distanceRange?: [number, number]
  /** Snakes speed (Guide p.160): how fast the snakes creep. A
   *  multiplier, 1 = normal speed (shown as 50% in the editor, as for
   *  fireSpeed). Falls back to fireSpeed on effects stored before this
   *  field existed. */
  snakeSpeed?: number
  /** Fixed duration in milliseconds (Guide p.150). Absent = derived from speed. */
  durationMs?: number
  /** Timing mode (Guide p.150). Absent = legacy: beat when syncToBpm, fixed otherwise. */
  timingMode?: EffectTimingMode
  /** Beat-controlled timing (Guide p.150): beats per cycle (÷2 repeats twice per beat). */
  beatMultiplier?: number
  /** Drawable curve effects (Guide pp.161-164): one curve per component. Present = drawn
   *  curve; absent = the waveform oscillator. */
  curveComponents?: CurveComponent[]
  /** Curve effects on Color (Guide p.161): the color model of the component curves. */
  colorModel?: 'hsb' | 'rgb' | 'cmy'
  /** Movement effects (Guide pp.165-171): the path id in show.movementPaths, or a built-in
   *  path name ('Circle' | 'Figure Eight' | 'Line'). */
  movementPathId?: string
  /** Movement effects (Guide p.166): pan/tilt offset in degrees between consecutive fixtures. */
  panOffset?: number
  tiltOffset?: number
  /** Curve Position options / movement options (Guide pp.164-166). */
  mirrorPan?: boolean
  mirrorTilt?: boolean
  /** The effect's values are added to the values from lower-priority cues (Guide pp.164-166). */
  relative?: boolean
  /** Fixture order (Guide pp.151-152). Absent = 'forward' (patch order). */
  fixtureOrder?: EffectFixtureOrder
  /** Custom order numbers (Guide pp.152-153): per-fixture number, edited in
   *  the Preview. Fixtures sharing a number act as a single pixel; a skipped
   *  number leaves a gap in the effect. Absent = no custom numbers yet. */
  customFixtureNumbers?: Record<string, number>
  /** Random (Fixed) order seed (Guide p.151): re-rolled each time Random (Fixed)
   *  is picked in the Fixture Order menu, and stored so the order stays fixed
   *  afterwards, including across reloads. Absent = the legacy id-only hash,
   *  so effects saved before the seed existed keep their order on upgrade. */
  randomOrderSeed?: number
  /** Fixture order origin (Guide p.152). */
  fixtureOrderOrigin?: 'start-end' | 'from-center' | 'to-center'
  /** Fixture order grouping: treat N adjacent pixels as one (Guide p.152). */
  fixtureGrouping?: number
  /** Fixture order repeat: repeat the effect after every Nth pixel (Guide p.152). */
  fixtureRepeat?: number
  /** Fixture order: consider pixel distances in the Preview (Guide pp.151-152). */
  considerSpacing?: boolean
  /** Fixture order: treat all beams of a fixture as a single pixel ('fixtures') or each
   *  individually controllable beam group as a pixel ('beams'). Default 'beams'. */
  pixelMode?: 'fixtures' | 'beams'
  /** Custom direction angle in degrees (Guide p.152): pixels are passed through along this
   *  direction as they appear in the Preview. */
  customDirectionAngle?: number
  owner?: { type: 'preset' | 'sequence' | 'cue'; id: string }
  phaseSpread: number // degrees of fan-out across targeted fixtures
  minValue?: number
  maxValue?: number
  /** Overlay effects (Guide p.173): multiple effects for one property add their values;
   *  colors use the 'screen' blend mode. */
  blendMode?: 'replace' | 'add' | 'max' | 'screen'
  enabled: boolean
  /** In the Preset Palette (Jake, 28 Nov 2026): creating an effect in
   *  LightKey attaches it to the fixtures — it does NOT put it in the
   *  palette until you right-click and add it there. Newly created
   *  effects are false (they run on their fixtures but have no palette
   *  row); effects loaded from an old show are migrated to true, so
   *  existing shows keep showing their palette effects. The effect
   *  editor/chooser lists project effects regardless of this flag. */
  inPalette?: boolean
}

export interface PreviewTruss {
  id: string
  name: string
  shape: 'u' | 'straight' | 'curved' | 'circular'
  x: number
  y: number
  /** Depth towards the audience in the 3D Preview (metres; absent = 0). */
  z?: number
  /** Height above the floor in the 3D Preview (world units). Absent = derived from y, so the 2D layout
   *  (where trusses at different heights are spread apart) and the 3D rig can differ. */
  height3d?: number
  width: number
  height: number
  rotation: number
  /** Curved truss only: start / end angle of the arc in degrees, in the
   *  truss's local frame (0° = +x, increasing clockwise). The arc is the
   *  ellipse in the width × height box; defaults are a 90° arc, top
   *  (−90°) to right (0°). A circular truss ignores these (full 360°). */
  startAngle?: number
  endAngle?: number
}

/** Text formatting for Live page objects (7.8). */
export interface LiveObjectStyle {
  fontSize?: number
  bold?: boolean
  italic?: boolean
  color?: string
  align?: 'left' | 'center' | 'right'
}

export type LiveObjectKind = 'cue' | 'list' | 'label' | 'frame'
export type LiveDefaultStyles = Partial<Record<LiveObjectKind, LiveObjectStyle>>

/** Configuration for a frame annotation (7.9). Percentages default to 100. */
export interface FrameConfig {
  /** When true, activating one cue in the frame releases the others. */
  exclusive?: boolean
  /** Intensity modifier applied to cues in the frame, as a percentage (0–200). */
  intensity?: number
  /** Speed modifier for effects on cues in the frame, as a percentage (0–200). */
  speed?: number
}

/** LightKey's default button priority (guide ch.11, p.204; Jake's
 *  screenshot, 27 Nov 2026 — the Priority submenu shows 5 — Normal
 *  checked on a button whose priority was never set). A button with no
 *  stored priority behaves as 5, so a button explicitly set to 1 —
 *  Lowest loses to it and one set to 9 — Highest beats it. Lives in
 *  shared so the migration fill, the output sort and the menu agree. */
export const DEFAULT_CUE_PRIORITY = 5

/** Which fixture property a fader confines itself to (LightKey guide
 *  ch.11, p.204: Controls (faders) — "If you select All Properties
 *  (the default), dragging the fader affects all properties defined
 *  in the cue. If you select individual properties, like Dimmer,
 *  Color, or Iris, only those properties are affected by the fader's
 *  value"). 'all' (absent = all) is the default. */
export type FaderControlProperty = 'dimmer' | 'color' | 'pan' | 'tilt' | 'focus' | 'zoom' | 'iris' | 'frost' | 'fog'

/** Which aspects the Speed modifier affects (LightKey guide ch.11,
 *  pp.206–207, the Speed modifier's Options menu). */
export type SpeedModifierAspect =
  | 'sequenceSpeed' | 'effectSpeed' | 'rainbowSpeed' | 'vectorSpeed' | 'infinitePanTiltSpeed'
  | 'goboRotationSpeed' | 'goboShakeSpeed' | 'goboChangeSpeed' | 'strobeSpeed' | 'shutterPulseSpeed' | 'prismRotationSpeed'

export interface LiveControl {
  id: string
  name: string
  /** The control's form (LightKey guide ch.11, p.179 + p.204): a Push
   *  Button activates or deactivates a cue; a Fader (horizontal or
   *  vertical) controls how much of the cue affects the output, 0–100%.
   *  What our build used to call a "Toggle Button" type does not exist
   *  — it is a Push Button with Toggle behaviour (Jake, 27 Nov 2026).
   *  Type and Behaviour are separate axes: see `behavior` below. */
  type: 'push' | 'faderHorizontal' | 'faderVertical'
  /** How a Push Button activates its cue (guide p.204): Toggle latches
   *  (click once on, click again off — the default); Flash is active
   *  only while held. Faders have no behaviour. Absent = Toggle. */
  behavior?: 'toggle' | 'flash'
  /** Which fixture properties the fader value affects (guide p.204,
   *  Controls (faders)). Only read for Fader controls. 'all' (absent
   *  = all) means dragging affects every property defined in the cue;
   *  a single property confines the fader to it — only that property
   *  is scaled by the fader value, the rest apply at full value while
   *  the fader is above 0. */
  faderControls?: 'all' | FaderControlProperty
  /** The cue this button holds (Jake, 27 Nov 2026 — cues live only
   *  inside the button or cuelist step that holds them; there is no
   *  shared cue object any more). Absent = a standalone button, which
   *  carries only its own presetIds / sequenceIds / adHocValues. The
   *  cue is a full, separate copy: editing it changes nothing anywhere
   *  else, and deleting the button deletes the cue with it. */
  cue?: CueDef
  presetIds: string[]
  /** Sequences started while this cue is active (7.10). */
  sequenceIds?: string[]
  /** Effects run while this button is active (Jake, 26 Nov 2026 — proven
   *  in LightKey by his own test, not the guide: dragging a colour effect
   *  onto the Live window creates a button for it, and pressing the button
   *  runs the effect. Guide ch.11 never mentions effects on Live buttons;
   *  his test wins where they conflict. The button is the switch: the
   *  effect runs while the button's level is above zero (see
   *  activeLiveEffectIds / activeOwnedEffects), for toggle and flash
   *  alike. */
  effectIds?: string[]
  adHocValues?: Record<string, Record<string, number>>
  x?: number
  y?: number
  width?: number
  height?: number
  /** Id of another object on this page; this object moves with it (7.7). */
  attachedTo?: string
  style?: LiveObjectStyle
  timing?: { fadeInMs: number; fadeOutMs: number; delayMs: number; curve: FadeCurve }
  appearance?: { color: string; releaseOthers: boolean }
  modifiers?: { intensity: number; speed: number; size: number }
  /** LightKey modifiers selected for this button (guide ch.11, pp.205–
   *  207): the ones the operator chose to control in the Live view,
   *  from the Modifiers submenu. The values themselves are set in the
   *  Live view and applied to the final output — that value control and
   *  output application are not built yet (Jake, 27 Nov 2026 — open
   *  question); this field is the selection the menu proves. */
  selectedModifiers?: string[]
  priority?: number
  frameStep?: 'next' | 'previous'
  /** Activate this cue when the project opens (Guide ch.11, p.204).
   *  Ignored when the startup mode restores the last state, as the guide
   *  requires. Only cues on the visible page are activated. */
  activateAtStartup?: boolean
  /** Activate this cue before quitting (guide ch.11, p.204). Stored
   *  preference only — the quit-flow wiring is a separate piece, not
   *  built yet (parked 27 Nov 2026: the Mac quit hang was only just
   *  fixed, so the quit path is not touched here). */
  activateBeforeQuitting?: boolean
  /** Exclude this button from Live Triggers (guide ch.11 — the
   *  inspector's Live Triggers section, Jake's screenshot 27 Nov
   *  2026). Stored; the trigger wiring itself is not built yet. */
  excludeFromLiveTriggers?: boolean
  /** Which aspects the Speed modifier affects (guide pp.206–207, the
   *  Speed modifier's Options menu). Absent = every applicable aspect. */
  speedModifierOptions?: SpeedModifierAspect[]
  /** Always active (Guide ch.11, p.204): applies when this button is
   *  attached to others — one of the attached buttons stays active at
   *  any time, so turning this one off while it is the only lit button
   *  in its group is refused. */
  alwaysActive?: boolean
  /** NDI Ambience button (Jake, 23 Nov 2026): a toggle that turns the
   *  ambience output layer on/off. It carries no cue, presets or
   *  sequences — the Live layer contributes nothing for it, and App's
   *  ambience effect translates its level into the NDI session. */
  ndiAmbience?: boolean
}

export type FadeCurve = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out' | 's-curve'

export interface LivePage {
  id: string
  name: string
  /** 'page' is a plain button page; 'cuelist' is a page built around a cue list (Guide ch.11, p.176). */
  kind?: 'page' | 'cuelist'
  controls: LiveControl[]
  cueListWidgets?: { id: string; cueListId: string; x: number; y: number; width?: number; height?: number; attachedTo?: string; style?: LiveObjectStyle }[]
  annotations?: { id: string; type: 'label' | 'frame'; text: string; x: number; y: number; width: number; height: number; attachedTo?: string; style?: LiveObjectStyle; frame?: FrameConfig }[]
  fadeMs?: number
  /** Styles applied to newly created objects on this page (7.8). */
  defaultStyles?: LiveDefaultStyles
}

export interface ShowDef {
  sequences?: SequenceDef[]
  presetGroups?: PresetGroup[]
  colorFavorites?: string[]
  fixtureGroups?: FixtureGroup[]
  fixtureProfiles?: FixtureProfile[]
  favoriteProfileIds?: string[]
  stageObjects?: StageObject[]
  /** Custom venue for the 3D preview. Absent means the default venue. */
  venue3d?: Venue3D
  /** 3D Preview look: brightness of beam landing patches (0..1, default 0.5) and of beams in the air (0..2, default 1). */
  preview3dLook?: { surfaceGlow: number; beamBrightness: number }
  layout?: { preview: boolean; palette: boolean; inspector: boolean; shortcuts: boolean; timeline?: boolean }
  /** Timeline songs (Jake, 2 Dec 2026): the audio-driven cue lists.
   *  Absent (old shows) = no songs. */
  timelines?: TimelineSongDef[]
  /** When true, switching Live pages releases cues instead of restoring that page's active levels. */
  deactivateOnPageSwitch?: boolean
  /** The cue to restore on load, by the id of the INLINE cue that holds
   *  it (Jake, 27 Nov 2026 — the project-wide cue store is gone, but
   *  the startup restore still addresses one cue by id). At load the
   *  id is resolved across holders — the button or cuelist step whose
   *  inline cue carries it — and the restore only fires when a lit
   *  button on the visible page holds that cue, as before. The
   *  migration (schema v6) remaps an old cue id onto the copy that
   *  lives on the startup page's lit button, so an old file restores
   *  exactly as it did. */
  startup?: { mode: 'none' | 'restore'; presetIds?: string[]; liveValues?: Record<string, number>; pageId?: string | null; cueId?: string | null }
  schemaVersion?: number // Missing in legacy version-0 project inputs.
  id: string
  name: string
  description?: string
  createdAt: number
  updatedAt: number
  fixtures: FixtureDef[]
  previewTrusses?: PreviewTruss[]
  livePages?: LivePage[]
  presets?: PresetDef[]
  automations: AutomationDef[]
  cueLists?: CueListDef[]
  midiMappings?: MidiMapping[]
  effects?: EffectDef[]
  effectTemplates?: EffectDef[]
  /** Movement paths (Guide ch.10, pp.165-171): stored independently of effects so they
   *  can be reused. Built-in paths (Circle, Figure Eight, Line) are not stored here. */
  movementPaths?: MovementPathDef[]
  masterIntensity?: number // 0-255
  bpm?: number
  audioPath?: string
  preferences?: {
    defaultFadeMs: number
    pageFadeMs: number
    theme: 'dark' | 'system'
    dmxProtocol: SerialDmxProtocol
  }
}

export interface FixtureGroup { id: string; name: string; parentId?: string | null; fixtureIds: string[] }
export interface PresetGroup { id: string; name: string; parentId?: string | null; exclusive: boolean; presetIds: string[]; sequenceIds?: string[]; effectIds?: string[] }

export interface StageObject {
  id: string
  kind: 'rectangle' | 'rounded-rectangle' | 'triangle' | 'ellipse' | 'line' | 'image' | 'text' | 'truss' | 'screen'
  name: string
  x: number
  y: number
  z?: number
  /** Height above the floor in the 3D Preview (world units). Absent = derived from y, so the 2D layout
   *  (where trusses at different heights are spread apart) and the 3D rig can differ. */
  height3d?: number
  width: number
  height: number
  rotation: number
  fill?: string
  stroke?: string
  opacity?: number
  text?: string
  imageSrc?: string
  fontSize?: number
  flipX?: boolean
  flipY?: boolean
  /** Locked in place on the Preview (Jake, 27 Nov 2026): a locked image
   *  cannot be dragged or corner-resized, but stays selectable so it can
   *  be unlocked again. */
  locked?: boolean
  trussShape?: PreviewTruss['shape']
  /** Curved truss only — see PreviewTruss.startAngle / endAngle. */
  startAngle?: number
  endAngle?: number
}

export interface VenuePoint {
  x: number
  y: number
}

export interface VenueSurface {
  id: string
  kind: 'stage' | 'floor' | 'wall'
  name: string
  position: { x: number; y: number; z: number }
  rotation: number
  color: string
  points: VenuePoint[]
}

export interface VenueSeating {
  id: string
  kind: 'seating'
  name: string
  position: { x: number; y: number; z: number }
  rotation: number
  rows: number
  seatsPerRow: number
  rowSpacing: number
  seatSpacing: number
  aisleWidth: number
  color: string
}

export type VenueObject = VenueSurface | VenueSeating
export interface Venue3D { objects: VenueObject[] }

export interface DmxStatus {
  connected: boolean
  port: string | null
  baudRate: number
  lastFrameAt: number | null
  frameCount: number
  universe: number
  error: string | null
  mode: 'virtual' | 'serial' | 'artnet'
  serialProtocol?: SerialDmxProtocol
  artnet?: { host: string; universe: number }
}

export type SerialDmxProtocol = 'open-dmx-usb' | 'enttec-usb-pro'

export interface DmxPortInfo {
  path: string
  manufacturer?: string
  serialNumber?: string
  pnpId?: string
  locationId?: string
  productId?: string
  vendorId?: string
}

export interface FixturePreset {
  id: string
  name: string
  type: FixtureType
  channels: number
}

export interface FixtureChannel {
  control?: 'slider' | 'color-wheel' | 'gobo-wheel' | 'options'
  slots?: { id: string; name: string; from: number; to: number; kind: 'slot' | 'spin' | 'scroll'; /** OFL capability type of this range when the profile came from OFL (e.g. 'ShutterStrobe', 'Effect', 'NoFunction', 'EffectSpeed', 'SoundSensitivity') — the range's meaning, which the name alone does not always carry (an EP4 "RGB colors switching" range is an auto program). Hand-authored slots leave it unset and callers fall back to the name. */ capabilityType?: string }[]
  number: number // zero-based offset within the fixture mode
  attribute: string
  propertyType: 'intensity' | 'color' | 'position' | 'other'
  min: number
  max: number
  defaultValue: number
  highlightValue: number
}
/** One of the five orientations in LightKey's Perspective picker (Guide
 *  p.60): the direction the beam points in relation to the viewing
 *  direction — up, down, left, right, or parallel to the viewing
 *  direction (towards/away from the viewer, the centre option). Only
 *  ONE perspective per fixture — LightKey's limitation, replicated here
 *  rather than "fixed" by offering both. In the picker's cross layout
 *  the top tile is "down" (a ceiling-hung fixture, head pointing down)
 *  and the bottom tile is "up" (Guide p.60 example). */
export type CalibrationPerspective = 'up' | 'down' | 'left' | 'right' | 'parallel'

/** Beam-direction calibration for one fixture (Piece 4, LightKey Guide
 *  pp.58–60). Angles are in degrees from the centre of the physical
 *  pan/tilt range (the home angle is always 0°); homeDirection is in
 *  Preview compass degrees (0 = up/north on the canvas, clockwise). */
export interface FixtureCalibration {
  /** Direction the beam points at home, Preview compass degrees. */
  homeDirection?: number
  /** The yoke turns the opposite way to LightKey's expectation — pan is
   *  mirrored before output (Rotation step flip, Guide p.59). */
  rotationReversed?: boolean
  /** Allowed pan range in degrees from the home angle; unset ends mean
   *  the profile's full range. */
  panMin?: number
  panMax?: number
  /** Allowed tilt range in degrees from the centre of the tilt range. */
  tiltMin?: number
  tiltMax?: number
  /** The fixture's orientation in relation to the viewing direction. */
  perspective?: CalibrationPerspective
}

export interface FixtureProfile {
  id: string
  name: string
  manufacturer: string
  legacyType: FixtureType
  /** A fixture the user created (duplicated from an OFL record, or their
   *  own): an OFL zip upload never updates it, whatever id it carries. */
  custom?: boolean
  /** Original OFL document is retained so unsupported metadata is never lost. */
  ofl?: { manufacturerKey: string; fixtureKey: string; source?: unknown }
  modes: { id: string; name: string; channels: FixtureChannel[]; beams?: { id: string; name: string; properties: Record<string, string> }[]; flexibleLeds?: { channelsPerLed: number; maxLeds: number; defaultLeds: number; minLeds?: number }; /** Total pan range in degrees from the fixture profile (Guide p.60 — "Lightkey needs to know a moving light's pan and tilt ranges"); OFL pan capabilities carry angleStart/angleEnd. Unset = the 540°/270° defaults in lib/calibration.ts. */ panRange?: number; /** Total tilt range in degrees from the fixture profile. */ tiltRange?: number }[]
}

export const FIXTURE_PRESETS: FixturePreset[] = BUILTIN_PROFILES.map((profile) => ({ id: profile.id, name: profile.name, type: profile.legacyType, channels: Math.max(...profile.modes[0].channels.map((c) => c.number)) + 1 }))
