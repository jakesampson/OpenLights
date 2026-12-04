import * as THREE from 'three'

export const FIXTURE_BODY_COLOR = 0x2c2c34
export const FIXTURE_SELECTED_COLOR = 0x4da3ff
const METAL = 0x6c6c78

export interface FixtureModel {
  /** Fixed parts: the hanging yoke / base. */
  root: THREE.Group
  /** The part that points at the beam direction. Front lens faces -Y. */
  head: THREE.Group
}

type Kind = 'moving-head' | 'wash' | 'spot' | 'par' | 'bar'

export function fixtureModelKind(type: string, cellCount: number): Kind {
  if (cellCount >= 2) return 'bar'
  if (type === 'moving-head') return 'moving-head'
  if (type === 'led-wash') return 'wash'
  if (type === 'dimmer') return 'spot'
  return 'par'
}

/** Cell spacing along a bar, in world units (matches the 3D beam spacing). */
export const BAR_CELL_SPACING = 0.45

const tinted = (geometry: THREE.BufferGeometry, color = FIXTURE_BODY_COLOR) => {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.35 }))
  mesh.userData.tint = color
  return mesh
}
const lens = (radius: number, y: number) => {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, 0.02, 24), new THREE.MeshBasicMaterial({ color: 0xf2efe0 }))
  mesh.position.y = y
  return mesh
}
const part = (geometry: THREE.BufferGeometry, x: number, y: number, z: number, color = METAL) => {
  const mesh = tinted(geometry, color)
  mesh.position.set(x, y, z)
  return mesh
}

function yoke(width: number, armHeight: number): THREE.Group {
  const group = new THREE.Group()
  for (const side of [-1, 1]) group.add(part(new THREE.BoxGeometry(0.05, armHeight, 0.08), side * width / 2, armHeight / 2 - 0.02, 0))
  group.add(part(new THREE.BoxGeometry(width + 0.05, 0.06, 0.12), 0, armHeight - 0.02, 0))
  group.add(part(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 12), 0, armHeight + 0.05, 0))
  return group
}

export function buildFixtureModel(type: string, cellCount: number): FixtureModel {
  const root = new THREE.Group()
  const head = new THREE.Group()
  const kind = fixtureModelKind(type, cellCount)
  if (kind === 'bar') {
    const width = cellCount * BAR_CELL_SPACING
    head.add(tinted(new THREE.BoxGeometry(width, 0.2, 0.26)))
    for (let i = 0; i < cellCount; i++) { const cell = lens(0.13, -0.105); cell.position.x = (i - (cellCount - 1) / 2) * BAR_CELL_SPACING; head.add(cell) }
    for (const side of [-1, 1]) {
      head.add(part(new THREE.CylinderGeometry(0.04, 0.04, 0.12, 10), side * width * 0.35, 0.15, 0))
      head.add(part(new THREE.BoxGeometry(0.1, 0.03, 0.12), side * width * 0.35, 0.21, 0))
    }
  } else if (kind === 'moving-head') {
    root.add(part(new THREE.BoxGeometry(0.42, 0.14, 0.42), 0, 0.5, 0, FIXTURE_BODY_COLOR))
    root.add(part(new THREE.CylinderGeometry(0.05, 0.05, 0.1, 12), 0, 0.62, 0))
    for (const side of [-1, 1]) root.add(part(new THREE.BoxGeometry(0.06, 0.55, 0.14), side * 0.22, 0.22, 0, FIXTURE_BODY_COLOR))
    head.add(tinted(new THREE.CylinderGeometry(0.17, 0.2, 0.4, 24)))
    head.add(part(new THREE.CylinderGeometry(0.1, 0.17, 0.16, 24), 0, 0.26, 0, FIXTURE_BODY_COLOR))
    head.add(lens(0.15, -0.205))
  } else {
    const radius = kind === 'wash' ? 0.27 : 0.2
    const length = kind === 'wash' ? 0.32 : 0.46
    root.add(yoke(radius * 2 + 0.1, radius + 0.2))
    head.add(tinted(new THREE.CylinderGeometry(radius, radius * 0.9, length, 28)))
    head.add(part(new THREE.CylinderGeometry(radius * 0.7, radius * 0.9, 0.14, 20), 0, length / 2 + 0.06, 0, FIXTURE_BODY_COLOR))
    head.add(lens(radius * 0.85, -length / 2 - 0.005))
    if (kind === 'spot') {
      // Barn door flaps.
      for (const side of [-1, 1]) {
        const flap = part(new THREE.BoxGeometry(0.02, 0.16, radius * 2), side * (radius + 0.06), -length / 2 - 0.05, 0, FIXTURE_BODY_COLOR)
        flap.rotation.z = side * 0.35
        head.add(flap)
      }
    } else {
      const ring = part(new THREE.TorusGeometry(radius, 0.018, 8, 28), 0, -length / 2, 0, METAL)
      ring.rotation.x = Math.PI / 2
      head.add(ring)
    }
  }
  root.add(head)
  return { root, head }
}

export function setFixtureModelTint(root: THREE.Object3D, selected: boolean) {
  root.traverse((item) => {
    if (!(item instanceof THREE.Mesh) || typeof item.userData.tint !== 'number') return
    const material = item.material as THREE.MeshStandardMaterial
    material.color.setHex(selected ? FIXTURE_SELECTED_COLOR : item.userData.tint)
    material.emissive.setHex(selected ? 0x0b2748 : 0)
  })
}

export function disposeFixtureModel(root: THREE.Object3D) {
  root.traverse((item) => {
    if (!(item instanceof THREE.Mesh)) return
    item.geometry.dispose()
    ;(item.material as THREE.Material).dispose()
  })
}
