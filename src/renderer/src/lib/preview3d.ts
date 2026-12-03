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
