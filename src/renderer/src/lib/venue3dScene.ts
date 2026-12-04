import * as THREE from 'three'
import type { VenueObject, VenuePoint, VenueSurface } from '@shared/types'

/** World height of the ground a stage block stands on; the stage is solid from here up to its top (position.y). */
export const STAGE_GROUND_Y = -0.8

export function venueSurfaceGeometry(surface: VenueSurface): THREE.BufferGeometry {
  const shape = new THREE.Shape()
  surface.points.forEach((point, index) => index ? shape.lineTo(point.x, point.y) : shape.moveTo(point.x, point.y))
  shape.closePath()
  const geometry = surface.kind === 'stage'
    ? new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.05, surface.position.y - STAGE_GROUND_Y), bevelEnabled: false })
    : new THREE.ShapeGeometry(shape)
  if (surface.kind !== 'wall') geometry.rotateX(Math.PI / 2)
  return geometry
}

export function venuePointPosition(surface: VenueSurface, point: VenuePoint): THREE.Vector3 {
  return surface.kind === 'wall' ? new THREE.Vector3(point.x, point.y, 0) : new THREE.Vector3(point.x, 0, point.y)
}

export function venueEdgeMidpoint(surface: VenueSurface, index: number): THREE.Vector3 {
  const a = surface.points[index], b = surface.points[(index + 1) % surface.points.length]
  return venuePointPosition(surface, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
}

/** Outward-or-inward unit normal of an edge, in the surface's own 2D coordinates. */
export function venueEdgeNormal(surface: VenueSurface, index: number): VenuePoint {
  const a = surface.points[index], b = surface.points[(index + 1) % surface.points.length]
  const length = Math.hypot(b.x - a.x, b.y - a.y) || 1
  return { x: -(b.y - a.y) / length, y: (b.x - a.x) / length }
}

/** Keep the point and edge handles on a selected surface in step with its points. */
export function updateVenueHandles(group: THREE.Group, surface: VenueSurface) {
  for (const child of group.children) {
    if (typeof child.userData.venuePoint === 'number') child.position.copy(venuePointPosition(surface, surface.points[child.userData.venuePoint]))
    else if (typeof child.userData.venueEdge === 'number') child.position.copy(venueEdgeMidpoint(surface, child.userData.venueEdge))
  }
}

export function buildVenueObject(object: VenueObject, selected: boolean, editable: boolean, selectedPoint: number | null, selectedEdge: number | null = null): THREE.Group {
  const group = new THREE.Group()
  group.position.set(object.position.x, object.position.y, object.position.z)
  group.rotation.y = object.rotation * Math.PI / 180
  const mark = (item: THREE.Object3D) => { item.userData.venueId = object.id }
  if (object.kind !== 'seating') {
    const material = new THREE.MeshStandardMaterial({ color: object.color, roughness: 0.9, side: THREE.DoubleSide, emissive: selected ? 0x18283a : 0 })
    const mesh = new THREE.Mesh(venueSurfaceGeometry(object), material)
    mark(mesh)
    group.add(mesh)
    if (editable && selected) {
      object.points.forEach((point, index) => {
        const handle = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 8), new THREE.MeshBasicMaterial({ color: selectedPoint === index ? 0xffd34d : 0x59b9ff, depthTest: false }))
        handle.position.copy(venuePointPosition(object, point))
        handle.renderOrder = 20
        mark(handle)
        handle.userData.venuePoint = index
        group.add(handle)
      })
      object.points.forEach((_, index) => {
        if (object.points.length > 40) return
        const handle = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.6), new THREE.MeshBasicMaterial({ color: selectedEdge === index ? 0xffd34d : 0xff8a3d, depthTest: false }))
        handle.position.copy(venueEdgeMidpoint(object, index))
        handle.renderOrder = 20
        mark(handle)
        handle.userData.venueEdge = index
        group.add(handle)
      })
    }
  } else {
    const count = object.rows * object.seatsPerRow
    const seats = new THREE.InstancedMesh(new THREE.BoxGeometry(0.8, 0.9, 0.8), new THREE.MeshStandardMaterial({ color: object.color, roughness: 0.95, emissive: selected ? 0x18283a : 0 }), count)
    const heads = new THREE.InstancedMesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshStandardMaterial({ color: 0xc09a82, roughness: 0.8 }), count)
    const matrix = new THREE.Matrix4()
    let index = 0
    for (let row = 0; row < object.rows; row++) {
      for (let seat = 0; seat < object.seatsPerRow; seat++) {
        const side = seat < object.seatsPerRow / 2 ? -1 : 1
        const x = (seat - (object.seatsPerRow - 1) / 2) * object.seatSpacing + side * object.aisleWidth / 2
        const z = row * object.rowSpacing
        matrix.makeTranslation(x, 0.45, z)
        seats.setMatrixAt(index, matrix)
        matrix.makeTranslation(x, 1.2, z)
        heads.setMatrixAt(index, matrix)
        index++
      }
    }
    seats.instanceMatrix.needsUpdate = true
    heads.instanceMatrix.needsUpdate = true
    mark(seats)
    mark(heads)
    group.add(seats, heads)
  }
  return group
}

export function disposeVenueGroup(group: THREE.Object3D) {
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return
    if (object instanceof THREE.InstancedMesh) object.dispose()
    object.geometry.dispose()
    const materials = Array.isArray(object.material) ? object.material : [object.material]
    for (const material of materials) material.dispose()
  })
}
