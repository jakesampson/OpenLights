import { distanceToTruss } from './trussGeometry'
import type { PreviewTruss } from '@shared/types'

/** Mapping from the 2D Preview's front-elevation canvas (800×340, y down)
 *  into the 3D Preview's world: X across the stage, Y up, Z towards the
 *  audience. One canvas unit is 0.05 world units across and 0.035 up. */
export const WORLD_PER_X = 0.05
export const WORLD_PER_Y = 0.035
/** Canvas y of the stage deck; anything lower sits on the floor. */
export const DECK_Y = 300
export const STAGE_DEPTH = 12

export function canvasToWorld(x: number, y: number, z = 0): { x: number; y: number; z: number } {
  return { x: (x - 400) * WORLD_PER_X, y: Math.max(0, DECK_Y - y) * WORLD_PER_Y, z }
}

export const MIN_Z = -STAGE_DEPTH + 1
export const MAX_Z = 40

/** Inverse of canvasToWorld, clamped to the canvas (800×340) and the
 *  stage-to-audience depth range. z is rounded to 2 decimals, 0 omitted. */
export function worldToCanvas(x: number, y: number, z: number): { x: number; y: number; z?: number } {
  const cx = Math.max(0, Math.min(800, Math.round(x / WORLD_PER_X + 400)))
  const cy = Math.max(0, Math.min(340, Math.round(DECK_Y - y / WORLD_PER_Y)))
  const cz = Math.round(Math.max(MIN_Z, Math.min(MAX_Z, z)) * 100) / 100
  return cz ? { x: cx, y: cy, z: cz } : { x: cx, y: cy }
}

/** Turn the 2D beam (clockwise-from-down angle, foreshortening factor) into
 *  a unit 3D direction. The foreshortened part of the beam is its depth, so
 *  a beam facing the viewer in 2D points towards the audience (+Z). */
export function beamDirection3D(direction: number, lengthFactor: number): { x: number; y: number; z: number } {
  const rad = (direction * Math.PI) / 180
  const l = Math.max(0, Math.min(1, lengthFactor))
  const z = Math.sqrt(Math.max(0, 1 - l * l))
  return { x: -Math.sin(rad) * l, y: -Math.cos(rad) * l, z }
}

/** Beam cone dimensions: the length follows the dimmer, the radius follows
 *  the beam angle (degrees). */
export function beamCone(intensity: number, beamAngle: number, maxLength = 14): { length: number; radius: number } {
  const length = maxLength * Math.max(0, Math.min(255, intensity)) / 255
  return { length, radius: length * Math.tan((beamAngle / 2) * Math.PI / 180) }
}

export type Vec3 = { x: number; y: number; z: number }

/** Default 3D beam width: spots are tight, washes broad and soft. */
/** Moving heads and dimmer-only fixtures (one white/warm colour) are spotlights. */
const isSpot = (type: string) => type === 'moving-head' || type === 'dimmer'

export function defaultBeamAngle(type: string): number {
  if (isSpot(type)) return 8
  if (type === 'led-wash') return 50
  if (type === 'par') return 35
  return 21
}

/** Edge softness exponent for the beam falloff: low = crisp spot, high = washy. */
export function beamSoftness(type: string): number {
  return isSpot(type) ? 0.6 : type === 'led-wash' ? 2.4 : type === 'par' ? 1.6 : 1.2
}

export const AUTO_BEAM_MAX = 40

/** Canvas distance and depth (world units) within which a fixture counts as hung on a truss. */
export const HUNG_RADIUS = 14
export const HUNG_DEPTH = 1.5

/** Keys of the fixtures hanging on any of the trusses, so moving a truss carries them. */
export function hungFixtureKeys(fixtures: Array<{ key: string; pos: { x: number; y: number; z?: number } }>, trusses: PreviewTruss[]): string[] {
  return fixtures
    .filter((f) => trusses.some((t) => Math.abs((f.pos.z ?? 0) - (t.z ?? 0)) <= HUNG_DEPTH && distanceToTruss(f.pos, t) <= HUNG_RADIUS))
    .map((f) => f.key)
}

export function normalizeAim(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1
  const r = (n: number) => Math.round((n / l) * 1000) / 1000
  return { x: r(v.x), y: r(v.y), z: r(v.z) }
}

/** The resting aim swung by DMX pan/tilt (degrees from centre): tilt turns the
 *  beam about the horizontal axis across it, pan turns it about vertical. */
export function aimedBeamDirection(aim: Vec3, panDeg = 0, tiltDeg = 0): Vec3 {
  const rotate = (v: Vec3, axis: Vec3, deg: number): Vec3 => {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a)
    const dot = axis.x * v.x + axis.y * v.y + axis.z * v.z
    const cross = { x: axis.y * v.z - axis.z * v.y, y: axis.z * v.x - axis.x * v.z, z: axis.x * v.y - axis.y * v.x }
    return { x: v.x * c + cross.x * s + axis.x * dot * (1 - c), y: v.y * c + cross.y * s + axis.y * dot * (1 - c), z: v.z * c + cross.z * s + axis.z * dot * (1 - c) }
  }
  let h = { x: aim.z, y: 0, z: -aim.x } // up × aim, horizontal
  const hl = Math.hypot(h.x, h.z)
  h = hl < 1e-6 ? { x: 1, y: 0, z: 0 } : { x: h.x / hl, y: 0, z: h.z / hl }
  return normalizeAim(rotate(rotate(aim, h, tiltDeg), { x: 0, y: 1, z: 0 }, panDeg))
}

/** Unit direction from a fixture to a target point (a fixture sitting on the target keeps pointing down). */
export function aimAt(from: Vec3, to: Vec3): Vec3 {
  const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z }
  return Math.hypot(d.x, d.y, d.z) < 1e-6 ? { x: 0, y: -1, z: 0 } : normalizeAim(d)
}
