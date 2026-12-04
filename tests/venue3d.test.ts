import { describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import { defaultVenue3D, newVenueSeating, newVenueSurface, shapePoints, validVenuePolygon, venueObjectValid } from '../src/renderer/src/lib/venue3d'
import { buildVenueObject, disposeVenueGroup, STAGE_GROUND_Y, venuePointPosition, venueSurfaceGeometry } from '../src/renderer/src/lib/venue3dScene'
import { migrateShow } from '../src/shared/migrations'
import { defaultShow, useShowStore } from '../src/renderer/src/stores/showStore'

describe('3D venue geometry', () => {
  it('accepts custom concave outlines and rejects crossings and collapsed edges', () => {
    expect(validVenuePolygon([{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 4, y: 4 }, { x: 2, y: 2 }, { x: 0, y: 4 }])).toBe(true)
    expect(validVenuePolygon([{ x: 0, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }, { x: 4, y: 0 }])).toBe(false)
    expect(validVenuePolygon([{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 4, y: 4 }])).toBe(false)
  })

  it('renders stage points in the floor plane and wall points vertically', () => {
    const stage = newVenueSurface('stage', 'stage')
    const wall = newVenueSurface('wall', 'wall')
    expect(venuePointPosition(stage, { x: 2, y: 3 }).toArray()).toEqual([2, 0, 3])
    expect(venuePointPosition(wall, { x: 2, y: 3 }).toArray()).toEqual([2, 3, 0])
    const geometry = venueSurfaceGeometry(stage)
    geometry.computeBoundingBox()
    expect(geometry.boundingBox?.max.y).toBeCloseTo(0)
    expect(geometry.boundingBox?.min.y).toBeCloseTo(-0.8)
    geometry.dispose()
  })

  it('builds valid circle and semicircle outlines in the same bounding box, and keeps raised stages solid to the ground', () => {
    const rect = newVenueSurface('stage', 'stage').points
    const circle = shapePoints('circle', rect)
    const half = shapePoints('semicircle', rect)
    expect(validVenuePolygon(circle)).toBe(true)
    expect(validVenuePolygon(half)).toBe(true)
    expect(Math.max(...circle.map((p) => p.y))).toBeCloseTo(12)
    expect(Math.min(...half.map((p) => p.y))).toBeCloseTo(0)
    expect(Math.max(...half.map((p) => p.y))).toBeCloseTo(12)
    const stage = { ...newVenueSurface('stage', 'stage'), position: { x: 0, y: 1.5, z: 0 } }
    const geometry = venueSurfaceGeometry(stage)
    geometry.computeBoundingBox()
    expect(geometry.boundingBox?.max.y).toBeCloseTo(0)
    // Local geometry hangs below the group origin, which sits at the stage top.
    expect(geometry.boundingBox?.min.y).toBeCloseTo(STAGE_GROUND_Y - 1.5)
    geometry.dispose()
  })

  it('shows one edge handle per edge on an editable selected surface', () => {
    const stage = newVenueSurface('stage', 'stage')
    const group = buildVenueObject(stage, true, true, null)
    expect(group.children.filter((c) => typeof c.userData.venueEdge === 'number')).toHaveLength(4)
    disposeVenueGroup(group)
  })

  it('creates movable seating sections with the requested rows and spacing', () => {
    const section = { ...newVenueSeating('seats'), rows: 2, seatsPerRow: 4, rowSpacing: 3, seatSpacing: 2, aisleWidth: 0 }
    const group = buildVenueObject(section, false, false, null)
    const seats = group.children[0] as THREE.InstancedMesh
    const matrix = new THREE.Matrix4()
    const position = new THREE.Vector3()
    expect(seats.count).toBe(8)
    seats.getMatrixAt(0, matrix)
    expect(position.setFromMatrixPosition(matrix).toArray()).toEqual([-3, expect.closeTo(0.45), 0])
    seats.getMatrixAt(4, matrix)
    expect(position.setFromMatrixPosition(matrix).z).toBe(3)
    expect(venueObjectValid({ ...section, rows: 101 })).toBe(false)
    disposeVenueGroup(group)
  })

  it('preserves custom venue layouts through project saving, loading and undo', () => {
    vi.stubGlobal('window', { location: { search: '' }, electronAPI: { setChannels: vi.fn() } })
    useShowStore.getState().setShow(structuredClone(defaultShow))
    const venue = defaultVenue3D()
    venue.objects.push({ ...newVenueSeating('side'), position: { x: 10, y: 1, z: 15 }, rows: 3 })
    useShowStore.getState().updateProject({ venue3d: venue })
    const saved = JSON.parse(JSON.stringify(useShowStore.getState().showForSave()))
    expect(migrateShow(saved).venue3d).toEqual(venue)
    useShowStore.getState().undo()
    expect(useShowStore.getState().show?.venue3d).toBeUndefined()
    useShowStore.getState().redo()
    expect(useShowStore.getState().show?.venue3d).toEqual(venue)
    vi.unstubAllGlobals()
  })
})
