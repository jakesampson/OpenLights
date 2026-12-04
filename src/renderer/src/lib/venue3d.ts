import type { Venue3D, VenueObject, VenuePoint, VenueSeating, VenueSurface } from '@shared/types'

const rectangle = (width: number, height: number): VenuePoint[] => [
  { x: -width / 2, y: 0 }, { x: width / 2, y: 0 },
  { x: width / 2, y: height }, { x: -width / 2, y: height }
]

export function newVenueSurface(kind: VenueSurface['kind'], id: string): VenueSurface {
  const width = kind === 'stage' ? 40 : kind === 'floor' ? 52 : 12
  const height = kind === 'stage' ? 12 : kind === 'floor' ? 60 : 14
  return {
    id, kind, name: kind === 'stage' ? 'Stage' : kind === 'floor' ? 'Auditorium floor' : 'Wall',
    position: { x: 0, y: kind === 'floor' ? -0.2 : 0, z: -11 },
    rotation: 0, color: kind === 'stage' ? '#6a5a4c' : kind === 'floor' ? '#3a3a48' : '#2a2a38',
    points: rectangle(width, height)
  }
}

export type VenueShape = 'rectangle' | 'circle' | 'semicircle'

/** Rebuild a surface outline as a rectangle, ellipse or half-ellipse that fills the same bounding box. */
export function shapePoints(shape: VenueShape, points: VenuePoint[]): VenuePoint[] {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y)
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  const cx = (minX + maxX) / 2, rx = (maxX - minX) / 2, height = maxY - minY
  const round = (v: number) => Math.round(v * 1000) / 1000
  if (shape === 'rectangle') return [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }]
  if (shape === 'circle') {
    return Array.from({ length: 36 }, (_, i) => {
      const a = i / 36 * Math.PI * 2
      return { x: round(cx + rx * Math.cos(a)), y: round(minY + height / 2 + height / 2 * Math.sin(a)) }
    })
  }
  // Flat edge on the back (minY), curve towards the audience.
  return Array.from({ length: 19 }, (_, i) => {
    const a = i / 18 * Math.PI
    return { x: round(cx + rx * Math.cos(a)), y: round(minY + height * Math.sin(a)) }
  })
}

export function newVenueSeating(id: string): VenueSeating {
  return {
    id, kind: 'seating', name: 'Audience seating', position: { x: 0, y: 0, z: 7 }, rotation: 0,
    rows: 8, seatsPerRow: 18, rowSpacing: 1.8, seatSpacing: 1.3, aisleWidth: 1.6, color: '#8a3a5a'
  }
}

export function defaultVenue3D(): Venue3D {
  const floor = newVenueSurface('floor', 'venue-floor')
  const stage = newVenueSurface('stage', 'venue-stage')
  const back = { ...newVenueSurface('wall', 'venue-back'), name: 'Back wall', points: rectangle(40, 14) }
  const left = { ...newVenueSurface('wall', 'venue-left'), name: 'Left wall', position: { x: -20, y: 0, z: -5 }, rotation: -90 }
  const right = { ...newVenueSurface('wall', 'venue-right'), name: 'Right wall', position: { x: 20, y: 0, z: -5 }, rotation: -90 }
  return { objects: [floor, stage, back, left, right, newVenueSeating('venue-seats')] }
}

const cross = (a: VenuePoint, b: VenuePoint, c: VenuePoint) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

/** Reject degenerate and self-intersecting polygons before passing them to Three.js. */
export function validVenuePolygon(points: VenuePoint[]): boolean {
  if (points.length < 3 || points.some((p) => !p || !Number.isFinite(p.x) || !Number.isFinite(p.y))) return false
  let area = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length]
    if (Math.hypot(a.x - b.x, a.y - b.y) < 1e-6) return false
    area += a.x * b.y - b.x * a.y
    for (let j = i + 1; j < points.length; j++) {
      if (j === i + 1 || (i === 0 && j === points.length - 1)) continue
      const c = points[j], d = points[(j + 1) % points.length]
      const abC = cross(a, b, c), abD = cross(a, b, d), cdA = cross(c, d, a), cdB = cross(c, d, b)
      const onSegment = (p: VenuePoint, q: VenuePoint, r: VenuePoint) =>
        q.x >= Math.min(p.x, r.x) - 1e-9 && q.x <= Math.max(p.x, r.x) + 1e-9 &&
        q.y >= Math.min(p.y, r.y) - 1e-9 && q.y <= Math.max(p.y, r.y) + 1e-9
      if ((abC * abD < 0 && cdA * cdB < 0) ||
        (Math.abs(abC) < 1e-9 && onSegment(a, c, b)) || (Math.abs(abD) < 1e-9 && onSegment(a, d, b)) ||
        (Math.abs(cdA) < 1e-9 && onSegment(c, a, d)) || (Math.abs(cdB) < 1e-9 && onSegment(c, b, d))) return false
    }
  }
  return Math.abs(area) > 1e-6
}

export function venueObjectValid(object: VenueObject): boolean {
  if (!object || typeof object !== 'object' || typeof object.id !== 'string' || !object.id ||
      typeof object.name !== 'string' || typeof object.color !== 'string' || !object.position ||
      !['stage', 'floor', 'wall', 'seating'].includes(object.kind) || !/^#[0-9a-f]{6}$/i.test(object.color) ||
      ![object.position.x, object.position.y, object.position.z, object.rotation].every(Number.isFinite)) return false
  if (object.kind !== 'seating') return Array.isArray(object.points) && validVenuePolygon(object.points)
  return Number.isInteger(object.rows) && object.rows >= 1 && object.rows <= 100 &&
    Number.isInteger(object.seatsPerRow) && object.seatsPerRow >= 1 && object.seatsPerRow <= 100 &&
    Number.isFinite(object.rowSpacing) && object.rowSpacing > 0 &&
    Number.isFinite(object.seatSpacing) && object.seatSpacing > 0 &&
    Number.isFinite(object.aisleWidth) && object.aisleWidth >= 0
}
