import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import type { FixtureDef, PreviewTruss, StageObject, Venue3D, VenueObject, VenueSurface } from '@shared/types'
import { buildFixtureModel, disposeFixtureModel, setFixtureModelTint } from '../lib/fixtureModel3d'
import { fixtureBeams } from '@shared/fixtureProfiles'
import { previewBeamAppearance, previewBeamVector, previewCellBeams } from '../lib/previewOutput'
import { panTiltRange, channelToDegrees } from '../lib/calibration'
import { aimAt, aimedBeamDirection, AUTO_BEAM_MAX, beamDirection3D, beamSoftness, defaultBeamAngle, canvasToWorld, normalizeAim, STAGE_DEPTH, WORLD_PER_X, worldToCanvas, type Vec3 } from '../lib/preview3d'
import { usePreview3DStore } from '../stores/preview3dStore'
import { venueObjectValid } from '../lib/venue3d'
import { buildVenueObject, disposeVenueGroup, updateVenueHandles, venueEdgeNormal, venuePointPosition, venueSurfaceGeometry } from '../lib/venue3dScene'

/** A truss moved in 3D: x / depth are shared with the 2D layout, height is 3D-only. */
export interface TrussMove { x: number; z?: number; height3d: number }

export interface Preview3DFixture extends FixtureDef {
  key: string
  pos: { x: number; y: number; z?: number }
  intensity: number
  color: string
  values: Record<string, number>
}

type CanvasPos = { x: number; y: number; z?: number }
interface Props {
  fixtures: Preview3DFixture[]
  trusses: PreviewTruss[]
  stageObjects: StageObject[]
  venue: Venue3D
  venueEditing: boolean
  selectedVenueId: string | null
  selectedVenuePoint: number | null
  selectedVenueEdge: number | null
  onVenueSelect: (id: string | null, point?: number | null, edge?: number | null) => void
  onVenueCommit: (object: VenueObject) => void
  onVenueError: (message: string | null) => void
  onVenueEditing: (editing: boolean) => void
  /** XYZ arrows only appear when the Preview is editable. */
  editable: boolean
  /** House lights, 0..1 (1 = the default venue brightness). */
  houseLevel: number
  selectedFixtureIds: string[]
  selectedTrussIds: string[]
  onSelect: (selection: { fixtureIds: string[]; trussIds: string[] }) => void
  /** One edit: moved fixture instances (by instance key), moved trusses (by id)
   *  and new fixture aims (by fixture id; null clears the aim). */
  onCommit: (change: { fixtures: Record<string, CanvasPos>; trusses: Record<string, TrussMove>; aims: Record<string, Vec3 | null> }) => void
}

function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }))
  mesh.position.set(x, y, z)
  return mesh
}

const HOUSE_AMBIENT = 1.6, HOUSE_HEMI = 1.2, HOUSE_KEY = 1.4

function buildVenue(scene: THREE.Scene) {
  const ambient = new THREE.AmbientLight(0x8890b0, HOUSE_AMBIENT)
  const hemi = new THREE.HemisphereLight(0xaab4ff, 0x443322, HOUSE_HEMI)
  const key = new THREE.DirectionalLight(0xffffff, HOUSE_KEY)
  key.position.set(6, 14, 22)
  scene.add(ambient, hemi, key)
  return { ambient, hemi, key }
}

function buildStageObjects(group: THREE.Group, objects: StageObject[]) {
  for (const o of objects) {
    if (o.kind !== 'screen' && o.kind !== 'rectangle' && o.kind !== 'rounded-rectangle') continue
    const c = canvasToWorld(o.x + o.width / 2, o.y + o.height / 2)
    const plane = new THREE.Mesh(
      new THREE.PlaneGeometry(o.width * WORLD_PER_X, o.height * 0.035),
      new THREE.MeshBasicMaterial({ color: o.fill && /^#[0-9a-f]{6}$/i.test(o.fill) ? o.fill : 0x223344, transparent: true, opacity: o.opacity ?? 1 })
    )
    plane.position.set(c.x, Math.max(c.y, 1), -STAGE_DEPTH + 1.3)
    plane.rotation.z = -(o.rotation * Math.PI) / 180
    group.add(plane)
  }
}

const BODY_COLOR = 0x555560
const TRUSS_COLOR = 0xd0d4de
const SELECTED_COLOR = 0x4da3ff

export function Stage3DPreview(props: Props) {
  const [mode, setMode] = useState<'translate' | 'rotate' | 'target'>('translate')
  const modeRef = useRef(mode)
  modeRef.current = mode
  const gizmoRef = useRef<TransformControls | null>(null)
  const hostRef = useRef<HTMLDivElement>(null)
  const propsRef = useRef(props)
  propsRef.current = props
  const syncRef = useRef<(() => void) | null>(null)
  const houseRef = useRef<((level: number) => void) | null>(null)
  const cameraViewRef = useRef<((view: 'top' | 'front') => void) | null>(null)

  useEffect(() => {
    const host = hostRef.current
    if (!host) return
    const renderer = new THREE.WebGLRenderer({ antialias: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    host.appendChild(renderer.domElement)
    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x14141c)
    scene.fog = new THREE.Fog(0x14141c, 40, 110)
    const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 200)
    camera.position.set(0, 3.2, 20)
    const orbit = new OrbitControls(camera, renderer.domElement)
    orbit.target.set(0, 3.5, 0)
    orbit.maxPolarAngle = Math.PI * 0.52
    orbit.update()
    cameraViewRef.current = (view) => {
      if (view === 'top') {
        orbit.target.set(0, 0, -5)
        camera.position.set(0, 24, -4.9)
      } else {
        orbit.target.set(0, 5, -5)
        camera.position.set(0, 10, 25)
      }
      orbit.update()
    }
    const houseLights = buildVenue(scene)
    houseRef.current = (level) => {
      houseLights.ambient.intensity = HOUSE_AMBIENT * level
      houseLights.hemi.intensity = HOUSE_HEMI * level
      houseLights.key.intensity = HOUSE_KEY * level
    }
    houseRef.current(propsRef.current.houseLevel)
    const objectsGroup = new THREE.Group()
    const venueGroup = new THREE.Group()
    const rig = new THREE.Group()
    scene.add(objectsGroup, venueGroup, rig)
    const venueMeshes = new Map<string, THREE.Group>()
    let lastVenue: Venue3D | null = null
    let lastVenueSelection = ''
    const beamRay = new THREE.Raycaster()
    const poolGeo = new THREE.PlaneGeometry(1, 1)
    const coneGeo = new THREE.ConeGeometry(1, 1, 64, 1, true).translate(0, -0.5, 0)
    // The lit patch where a beam lands is the brightest part; the beam in air stays faint.
    const poolTexture = (() => {
      const c = document.createElement('canvas'); c.width = c.height = 64
      const g = c.getContext('2d')
      if (g) { const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32); grad.addColorStop(0, 'rgb(255,255,255)'); grad.addColorStop(0.3, 'rgb(115,115,115)'); grad.addColorStop(0.65, 'rgb(25,25,25)'); grad.addColorStop(1, 'rgb(0,0,0)'); g.fillStyle = grad; g.fillRect(0, 0, 64, 64) }
      return new THREE.CanvasTexture(c)
    })()
    // Max blending: where patches overlap, the brightest light wins instead of the sum. Output is opaque
    // black-to-colour, so the brightness is carried in the colour itself.
    const makePool = () => {
      // A flat decal laid on the surface the beam lands on (not a camera-facing sprite), so it can't float or slice through geometry.
      const pool = new THREE.Mesh(poolGeo, new THREE.MeshBasicMaterial({ map: poolTexture, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false }))
      pool.raycast = () => {}
      return pool
    }
    const makeBeam = () => {
      const beam = new THREE.Mesh(coneGeo, new THREE.ShaderMaterial({
        transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { uColor: { value: new THREE.Color(1, 1, 1) }, uOpacity: { value: 0.5 }, uSoft: { value: 1 }, uFadeStart: { value: 2 } },
        vertexShader: 'varying vec3 vN; varying vec3 vV; varying float vT; void main(){ vN = normalize(normalMatrix * normal); vec4 mv = modelViewMatrix * vec4(position,1.0); vV = normalize(-mv.xyz); vT = clamp(-position.y, 0.0, 1.0); gl_Position = projectionMatrix * mv; }',
        fragmentShader: 'uniform vec3 uColor; uniform float uOpacity; uniform float uSoft; uniform float uFadeStart; varying vec3 vN; varying vec3 vV; varying float vT; void main(){ float core = pow(abs(dot(normalize(vN), normalize(vV))), uSoft); float fade = mix(1.0, 0.25, vT); float tail = uFadeStart < 1.0 ? 1.0 - smoothstep(uFadeStart, 1.0, vT) : 1.0; float a = core * fade * tail * uOpacity; gl_FragColor = vec4(uColor * a, a); }'
      }))
      beam.raycast = () => {}
      beam.userData.pool = makePool()
      return beam
    }
    const fixtureMeshes = new Map<string, { mesh: THREE.Group; beams: THREE.Mesh[]; body: THREE.Group; head: THREE.Group; sig: string; hang: number; truss: string | null; aimLine: THREE.Line; fixtureId: string; dir: THREE.Vector3; beamOn: boolean }>()
    const trussMeshes = new Map<string, { mesh: THREE.Mesh; width: number }>()

    // CAD-style gizmo: red X / green Y / blue Z arrows, each drags one axis.
    const pivot = new THREE.Object3D()
    scene.add(pivot)
    const gizmo = new TransformControls(camera, renderer.domElement)
    gizmo.setMode('translate')
    gizmo.setSize(1.1)
    gizmo.attach(pivot)
    const gizmoHelper = gizmo.getHelper()
    gizmoHelper.visible = false
    scene.add(gizmoHelper)
    gizmo.enabled = false

    gizmoRef.current = gizmo
    // Aim target: selected lights all point at this marker.
    const target = new THREE.Vector3(0, 1.5, 0)
    let targetKey = ''
    const marker = new THREE.Group()
    marker.add(new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12), new THREE.MeshBasicMaterial({ color: 0xff4d4d, depthTest: false })))
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.04, 8, 32), new THREE.MeshBasicMaterial({ color: 0xff4d4d, depthTest: false }))
    ring.rotation.x = Math.PI / 2
    marker.add(ring)
    marker.renderOrder = 10
    marker.visible = false
    scene.add(marker)
    const aimSelectedAtTarget = () => {
      for (const e of fixtureMeshes.values()) {
        if (!propsRef.current.selectedFixtureIds.includes(e.fixtureId)) continue
        const d = aimAt(e.body.position, target)
        e.dir.set(d.x, d.y, d.z)
        orient(e)
      }
    }
    const Y_DOWN = new THREE.Vector3(0, -1, 0)
    const orient = (entry: { mesh: THREE.Object3D; head: THREE.Object3D; aimLine: THREE.Line; dir: THREE.Vector3 }) => {
      const q = new THREE.Quaternion().setFromUnitVectors(Y_DOWN, entry.dir.clone().normalize())
      entry.mesh.quaternion.copy(q)
      entry.head.quaternion.copy(q)
      entry.aimLine.quaternion.copy(q)
    }

    type Moving = { obj: THREE.Object3D; extra: THREE.Object3D[]; start: THREE.Vector3; key: string; kind: 'fixture' | 'truss'; entry?: ReturnType<typeof fixtureMeshes.get> }
    let dragging = false
    let suppressPick = false
    let dragStart = new THREE.Vector3()
    let moving: Moving[] = []
    let venueDrag: { original: VenueObject; draft: VenueObject; group: THREE.Group; point: number | null; edge: number | null; normal: THREE.Vector3 | null } | null = null

    const selectedTargets = (): Moving[] => {
      const p = propsRef.current
      const targets: Moving[] = []
      const rotating = modeRef.current !== 'translate'
      const trussIds = p.selectedTrussIds.filter((id) => trussMeshes.has(id))
      if (!rotating) {
        for (const id of trussIds) {
          const t = trussMeshes.get(id)!
          targets.push({ obj: t.mesh, extra: [], start: t.mesh.position.clone(), key: id, kind: 'truss' })
        }
      }
      const selected = new Set(p.selectedFixtureIds)
      // Lights hung on a moved truss travel with it, selected or not.
      const carried = new Set(rotating ? [] : [...fixtureMeshes].filter(([, e]) => e.truss !== null && trussIds.includes(e.truss)).map(([key]) => key))
      for (const [key, entry] of fixtureMeshes) {
        if (selected.has(entry.fixtureId) || carried.has(key)) {
          targets.push({ obj: entry.body, extra: [entry.mesh, entry.aimLine], start: entry.body.position.clone(), key, kind: 'fixture', entry })
        }
      }
      return targets
    }

    const placeGizmo = () => {
      const p = propsRef.current
      if (p.venueEditing) {
        const object = p.venue.objects.find((item) => item.id === p.selectedVenueId)
        const group = object && venueMeshes.get(object.id)
        const point = object && object.kind !== 'seating' && p.selectedVenuePoint !== null
          ? object.points[p.selectedVenuePoint] : undefined
        const edge = object && object.kind !== 'seating' && p.selectedVenueEdge !== null && !point && p.selectedVenueEdge < object.points.length
          ? p.selectedVenueEdge : null
        const show = Boolean(p.editable && object && group)
        gizmo.setMode('translate')
        gizmo.setSpace(point || edge !== null ? 'local' : 'world')
        // An edge slides along its own normal only, so a single axis is shown.
        gizmo.showX = true
        gizmo.showY = edge === null && (!point || object?.kind === 'wall')
        gizmo.showZ = edge === null && (!point || object?.kind !== 'wall')
        gizmo.enabled = show
        gizmoHelper.visible = show
        marker.visible = false
        if (show && object && group) {
          if (edge !== null && object.kind !== 'seating') {
            group.updateMatrixWorld(true)
            const n = venueEdgeNormal(object, edge)
            const normal = object.kind === 'wall' ? new THREE.Vector3(n.x, n.y, 0) : new THREE.Vector3(n.x, 0, n.y)
            const a = object.points[edge], b = object.points[(edge + 1) % object.points.length]
            pivot.position.copy(group.localToWorld(venuePointPosition(object, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })))
            pivot.quaternion.copy(group.quaternion).multiply(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), normal.normalize()))
          } else if (point && object.kind !== 'seating') {
            group.updateMatrixWorld(true)
            pivot.position.copy(group.localToWorld(venuePointPosition(object, point)))
            pivot.quaternion.copy(group.quaternion)
          } else {
            pivot.position.copy(group.position)
            pivot.quaternion.identity()
          }
        }
        return
      }
      const targets = selectedTargets()
      const show = p.editable && targets.length > 0
      const targeting = modeRef.current === 'target'
      gizmo.setMode(modeRef.current === 'rotate' ? 'rotate' : 'translate')
      gizmo.setSpace('world')
      gizmo.showX = gizmo.showY = gizmo.showZ = true
      gizmo.enabled = show
      gizmoHelper.visible = show
      marker.visible = show && targeting
      if (!targeting) targetKey = ''
      if (show && targeting) {
        const key = p.selectedFixtureIds.join(',')
        if (key !== targetKey) {
          targetKey = key
          const sum = new THREE.Vector3()
          for (const t of targets) {
            const e = t.entry!
            sum.add(e.dir.y < -0.05 ? e.body.position.clone().addScaledVector(e.dir, -e.body.position.y / e.dir.y) : e.body.position.clone().addScaledVector(e.dir, 8))
          }
          target.copy(sum.divideScalar(targets.length))
          target.y = Math.max(target.y, 0)
        }
        marker.position.copy(target)
        pivot.position.copy(target)
      } else if (show) {
        const centre = new THREE.Vector3()
        for (const t of targets) centre.add(t.obj.position)
        pivot.position.copy(centre.divideScalar(targets.length))
        pivot.quaternion.identity()
      }
    }

    gizmo.addEventListener('dragging-changed', (event) => {
      const active = Boolean((event as unknown as { value: boolean }).value)
      orbit.enabled = !active
      if (active) {
        dragging = true
        dragStart = pivot.position.clone()
        const p = propsRef.current
        if (p.venueEditing) {
          const object = p.venue.objects.find((item) => item.id === p.selectedVenueId)
          const group = object && venueMeshes.get(object.id)
          if (object && group) {
            const surface = object.kind === 'seating' ? null : object
            const edge = surface && p.selectedVenuePoint === null && p.selectedVenueEdge !== null && p.selectedVenueEdge < surface.points.length ? p.selectedVenueEdge : null
            let normal: THREE.Vector3 | null = null
            if (surface && edge !== null) {
              const n = venueEdgeNormal(surface, edge)
              normal = surface.kind === 'wall' ? new THREE.Vector3(n.x, n.y, 0) : new THREE.Vector3(n.x, 0, n.y)
            }
            venueDrag = { original: object, draft: structuredClone(object), group, point: surface ? p.selectedVenuePoint : null, edge, normal }
          }
          return
        }
        moving = selectedTargets()
        for (const m of moving) if (m.entry) m.start.copy(m.obj.position)
        return
      }
      if (!dragging) return
      dragging = false
      suppressPick = true
      if (venueDrag) {
        const change = venueDrag.draft
        venueDrag = null
        if (!venueObjectValid(change)) {
          propsRef.current.onVenueError('Invalid shape: points must not cross or collapse.')
          lastVenue = null
          syncRef.current?.()
        } else if (pivot.position.distanceTo(dragStart) > 1e-5) {
          propsRef.current.onVenueError(null)
          propsRef.current.onVenueCommit(change)
        }
        return
      }
      const change = { fixtures: {} as Record<string, CanvasPos>, trusses: {} as Record<string, TrussMove>, aims: {} as Record<string, Vec3 | null> }
      if (modeRef.current !== 'translate') {
        for (const m of moving) if (m.entry) change.aims[m.entry.fixtureId] = normalizeAim(m.entry.dir)
      } else {
        for (const m of moving) {
          const pos = worldToCanvas(m.obj.position.x, m.obj.position.y, m.obj.position.z)
          if (m.kind === 'truss') change.trusses[m.key] = { x: pos.x, ...(pos.z ? { z: pos.z } : {}), height3d: Math.max(0, Math.round(m.obj.position.y * 100) / 100) }
          // A light hung on a truss keeps its 2D height; only its position along the truss follows.
          else change.fixtures[m.key] = m.entry?.truss ? { ...pos, y: propsRef.current.fixtures.find((f) => f.key === m.key)?.pos.y ?? pos.y } : pos
        }
      }
      moving = []
      propsRef.current.onCommit(change)
    })
    const startDirs = new Map<string, THREE.Vector3>()
    gizmo.addEventListener('mouseDown', () => { startDirs.clear(); for (const m of selectedTargets()) if (m.entry) startDirs.set(m.key, m.entry.dir.clone()) })
    gizmo.addEventListener('objectChange', () => {
      if (venueDrag) {
        const { original, group, point, edge, normal } = venueDrag
        const round = (value: number) => Math.round(value * 100) / 100
        if (edge !== null && normal && original.kind !== 'seating') {
          // Slide both ends of the edge together along its normal.
          group.updateMatrixWorld(true)
          const start = group.worldToLocal(dragStart.clone())
          const now = group.worldToLocal(pivot.position.clone())
          const distance = now.sub(start).dot(normal)
          const n = venueEdgeNormal(original, edge)
          const next = (edge + 1) % original.points.length
          const updated: VenueSurface = { ...original, points: original.points.map((p, index) => index === edge || index === next ? { x: round(p.x + n.x * distance), y: round(p.y + n.y * distance) } : p) }
          venueDrag.draft = updated
          if (venueObjectValid(updated)) {
            const mesh = group.children[0]
            if (mesh instanceof THREE.Mesh) { mesh.geometry.dispose(); mesh.geometry = venueSurfaceGeometry(updated) }
            updateVenueHandles(group, updated)
          }
        } else if (point !== null && original.kind !== 'seating' && original.points[point]) {
          group.updateMatrixWorld(true)
          const local = group.worldToLocal(pivot.position.clone())
          const updated: VenueSurface = { ...original, points: original.points.map((p, index) => index === point ? { x: round(local.x), y: round(original.kind === 'wall' ? local.y : local.z) } : p) }
          venueDrag.draft = updated
          if (venueObjectValid(updated)) {
            const mesh = group.children[0]
            if (mesh instanceof THREE.Mesh) { mesh.geometry.dispose(); mesh.geometry = venueSurfaceGeometry(updated) }
            const handle = group.children.find((child) => child.userData.venuePoint === point)
            handle?.position.copy(venuePointPosition(updated, updated.points[point]))
            updateVenueHandles(group, updated)
          }
        } else {
          const delta = pivot.position.clone().sub(dragStart)
          const position = { x: round(original.position.x + delta.x), y: round(original.position.y + delta.y), z: round(original.position.z + delta.z) }
          group.position.set(position.x, position.y, position.z)
          venueDrag.draft = { ...original, position }
          if (original.kind === 'stage') {
            const mesh = group.children[0]
            if (mesh instanceof THREE.Mesh) { mesh.geometry.dispose(); mesh.geometry = venueSurfaceGeometry({ ...original, position }) }
          }
        }
        return
      }
      if (modeRef.current === 'target') {
        target.copy(pivot.position)
        marker.position.copy(target)
        aimSelectedAtTarget()
        return
      }
      if (modeRef.current === 'rotate') {
        for (const m of moving) {
          const start = startDirs.get(m.key)
          if (!m.entry || !start) continue
          m.entry.dir.copy(start).applyQuaternion(pivot.quaternion).normalize()
          orient(m.entry)
        }
        return
      }
      const delta = pivot.position.clone().sub(dragStart)
      for (const m of moving) {
        m.obj.position.copy(m.start).add(delta)
        for (const e of m.extra) e.position.copy(m.obj.position)
      }
    })

    // Click-to-select (a drag is an orbit, not a click).
    const raycaster = new THREE.Raycaster()
    let downAt: { x: number; y: number } | null = null
    const onDown = (event: PointerEvent) => { downAt = { x: event.clientX, y: event.clientY } }
    const onUp = (event: PointerEvent) => {
      const start = downAt
      downAt = null
      const p = propsRef.current
      if (suppressPick) { suppressPick = false; return }
      if (!start || !p.editable || dragging || event.button !== 0) return
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
      const rect = renderer.domElement.getBoundingClientRect()
      raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera)
      if (p.venueEditing) {
        const children = [...venueMeshes.values()].flatMap((group) => group.children)
        const handles = children.filter((item) => item.userData.venuePoint !== undefined)
        const edges = children.filter((item) => item.userData.venueEdge !== undefined)
        const hit = raycaster.intersectObjects(handles, false)[0]?.object ?? raycaster.intersectObjects(edges, false)[0]?.object ?? raycaster.intersectObjects(children.filter((item) => item.userData.venuePoint === undefined && item.userData.venueEdge === undefined), false)[0]?.object
        p.onVenueSelect(typeof hit?.userData.venueId === 'string' ? hit.userData.venueId : null, typeof hit?.userData.venuePoint === 'number' ? hit.userData.venuePoint : null, typeof hit?.userData.venueEdge === 'number' ? hit.userData.venueEdge : null)
        return
      }
      const pickables = [...[...fixtureMeshes.values()].map((e) => e.body), ...[...trussMeshes.values()].map((t) => t.mesh)]
      const rawHit = raycaster.intersectObjects(pickables, true)[0]?.object
      const hit = rawHit
      if (modeRef.current === 'target' && p.selectedFixtureIds.length && !hit) {
        const point = new THREE.Vector3()
        if (raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -1.5), point)) {
          target.copy(point)
          marker.position.copy(target)
          pivot.position.copy(target)
          aimSelectedAtTarget()
          const aims: Record<string, Vec3 | null> = {}
          for (const e of fixtureMeshes.values()) if (p.selectedFixtureIds.includes(e.fixtureId)) aims[e.fixtureId] = normalizeAim(e.dir)
          p.onCommit({ fixtures: {}, trusses: {}, aims })
        }
        return
      }
      const toggle = <T,>(list: T[], item: T) => list.includes(item) ? list.filter((x) => x !== item) : [...list, item]
      if (!hit) { if (!event.shiftKey) p.onSelect({ fixtureIds: [], trussIds: [] }); return }
      if (hit.userData.trussId) {
        const id = hit.userData.trussId as string
        p.onSelect({ fixtureIds: event.shiftKey ? p.selectedFixtureIds : [], trussIds: event.shiftKey ? toggle(p.selectedTrussIds, id) : [id] })
        return
      }
      const id = hit.userData.fixtureId as string
      p.onSelect({ fixtureIds: event.shiftKey ? toggle(p.selectedFixtureIds, id) : [id], trussIds: event.shiftKey ? p.selectedTrussIds : [] })
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)

    const resize = () => {
      const w = Math.max(host.clientWidth, 1), h = Math.max(host.clientHeight, 1)
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(host)

    syncRef.current = () => {
      if (dragging) return
      const { fixtures: fx, trusses: tr, stageObjects: so, selectedFixtureIds, selectedTrussIds, editable } = propsRef.current
      const p = propsRef.current
      const selectionKey = `${editable && p.venueEditing}:${p.selectedVenueId}:${p.selectedVenuePoint}:${p.selectedVenueEdge}`
      if (lastVenue !== p.venue || lastVenueSelection !== selectionKey) {
        disposeVenueGroup(venueGroup)
        venueGroup.clear()
        venueMeshes.clear()
        for (const object of p.venue.objects) {
          if (!venueObjectValid(object)) continue
          const group = buildVenueObject(object, editable && p.venueEditing && object.id === p.selectedVenueId, editable && p.venueEditing, p.selectedVenuePoint, p.selectedVenueEdge)
          venueMeshes.set(object.id, group)
          venueGroup.add(group)
        }
        lastVenue = p.venue
        lastVenueSelection = selectionKey
      }
      objectsGroup.clear()
      buildStageObjects(objectsGroup, so)

      const seenTrusses = new Set<string>()
      for (const t of tr) {
        seenTrusses.add(t.id)
        const w = t.shape === 'straight' ? t.width * WORLD_PER_X : Math.max(t.width * WORLD_PER_X, 0.3)
        let entry = trussMeshes.get(t.id)
        if (!entry || entry.width !== w) {
          if (entry) { rig.remove(entry.mesh); entry.mesh.geometry.dispose() }
          const mesh = box(w, 0.25, 0.25, TRUSS_COLOR, 0, 0, 0)
          mesh.userData.trussId = t.id
          rig.add(mesh)
          entry = { mesh, width: w }
          trussMeshes.set(t.id, entry)
        }
        const c = canvasToWorld(t.x, t.y, t.z ?? 0)
        entry.mesh.position.set(c.x, t.height3d ?? c.y, c.z)
        entry.mesh.rotation.z = -(t.rotation * Math.PI) / 180
        ;(entry.mesh.material as THREE.MeshStandardMaterial).color.set(selectedTrussIds.includes(t.id) ? SELECTED_COLOR : TRUSS_COLOR)
      }
      for (const [id, entry] of trussMeshes) {
        if (seenTrusses.has(id)) continue
        rig.remove(entry.mesh)
        entry.mesh.geometry.dispose()
        trussMeshes.delete(id)
      }

      // Fixtures always hang from the nearest truss above them: the model's top clamp sits on the truss underside.
      const snapUnderTruss = (origin: { x: number; y: number; z: number }, hang: number): string | null => {
        let best: { x: number; y: number; z: number; id: string } | null = null
        let bestDist = 3
        for (const t of tr) {
          const c = canvasToWorld(t.x, t.y, t.z ?? 0)
          const half = (t.shape === 'straight' ? t.width * WORLD_PER_X : Math.max(t.width * WORLD_PER_X, 0.3)) / 2
          const angle = -(t.rotation * Math.PI) / 180
          const ax = Math.cos(angle), ay = Math.sin(angle)
          const along = Math.max(-half, Math.min(half, (origin.x - c.x) * ax + (origin.y - c.y) * ay))
          const px = c.x + ax * along, py = c.y + ay * along
          const dist = Math.hypot(origin.x - px, origin.y - py, origin.z - c.z)
          // Distances use the 2D layout height; the truss's own 3D height then lifts the hung light with it.
          if (dist < bestDist) { bestDist = dist; best = { x: px, y: py + (t.height3d === undefined ? 0 : t.height3d - c.y), z: c.z, id: t.id } }
        }
        if (!best) return null
        origin.x = best.x
        origin.y = best.y - 0.125 - hang
        origin.z = best.z
        return best.id
      }
      const seen = new Set<string>()
      for (const f of fx) {
        seen.add(f.key)
        let entry = fixtureMeshes.get(f.key)
        if (!entry) {
          const mesh = new THREE.Group()
          const body = new THREE.Group()
          const aimLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]), new THREE.LineBasicMaterial({ color: 0xffd34d }))
          aimLine.raycast = () => {}
          rig.add(mesh, body, aimLine)
          entry = { mesh, beams: [], body, head: new THREE.Group(), sig: '', hang: 0.6, truss: null, aimLine, fixtureId: f.id, dir: new THREE.Vector3(0, -1, 0), beamOn: false }
          fixtureMeshes.set(f.key, entry)
        }
        const modelSig = `${f.type}:${fixtureBeams(f).length}`
        if (entry.sig !== modelSig) {
          disposeFixtureModel(entry.body)
          entry.body.clear()
          const model = buildFixtureModel(f.type, fixtureBeams(f).length)
          model.root.traverse((item) => { item.userData.fixtureId = f.id })
          entry.body.add(model.root)
          entry.head = model.head
          entry.sig = modelSig
          entry.hang = new THREE.Box3().setFromObject(model.root).max.y
        }
        entry.body.userData.fixtureId = f.id
        entry.body.traverse((item) => { item.userData.fixtureId = f.id })
        const origin = canvasToWorld(f.pos.x, f.pos.y, f.pos.z ?? 0)
        entry.truss = snapUnderTruss(origin, entry.hang)
        const vec = previewBeamVector(f, f.values, f.pos)
        const appearance = previewBeamAppearance(f, f.pos, f.color, f.values)
        let dir: Vec3
        if (f.aim3d) {
          const range = panTiltRange(f)
          dir = aimedBeamDirection(f.aim3d, typeof f.values.pan === 'number' ? channelToDegrees(range.pan, f.values.pan) : 0, typeof f.values.tilt === 'number' ? channelToDegrees(range.tilt, f.values.tilt) : 0)
        } else dir = beamDirection3D(vec.direction, vec.lengthFactor)
        // Multi-cell fixtures (e.g. a 4-cell bar) draw one narrow beam per cell, side by side.
        const cells = previewCellBeams(f, f.values, { color: appearance.color, opacity: Math.min(1, f.intensity / 255) })
        const parts = cells.length >= 2 ? cells : [{ color: appearance.color, opacity: Math.min(1, f.intensity / 255) }]
        const angle = typeof f.previewBeam?.beamAngle === 'number' ? f.previewBeam.beamAngle : cells.length >= 2 ? 34 : defaultBeamAngle(f.type)
        const manualLength = typeof f.previewBeam?.beamLength === 'number' && f.previewBeam.beamLength > 0 ? f.previewBeam.beamLength : null
        let length = manualLength ?? AUTO_BEAM_MAX
        let surfaceHit = false
        const surfaceNormal = new THREE.Vector3(0, 1, 0)
        const surfacePoint = new THREE.Vector3()
        let hasPlane = false
        if (manualLength === null) {
          // Default: the beam ends on the first venue surface it hits.
          beamRay.set(new THREE.Vector3(origin.x, origin.y, origin.z), new THREE.Vector3(dir.x, dir.y, dir.z).normalize())
          venueGroup.updateMatrixWorld(true)
          const targets: THREE.Object3D[] = []
          venueGroup.traverse((item) => { if (item instanceof THREE.Mesh && !(item instanceof THREE.InstancedMesh) && item.userData.venuePoint === undefined && item.userData.venueEdge === undefined) targets.push(item) })
          const hit = beamRay.intersectObjects(targets, false)[0]
          if (hit) {
            length = Math.min(length, hit.distance); surfaceHit = true
            if (hit.face) {
              surfaceNormal.copy(hit.face.normal).transformDirection(hit.object.matrixWorld)
              if (surfaceNormal.dot(beamRay.ray.direction) > 0) surfaceNormal.negate()
              surfacePoint.copy(hit.point); hasPlane = true
            }
          } else if (dir.y < -0.01 && origin.y > 0) {
            length = Math.min(length, origin.y / -dir.y)
            surfaceNormal.set(0, 1, 0); surfacePoint.set(origin.x + dir.x * length, 0, origin.z + dir.z * length); hasPlane = true
          }
        }
        const radius = length * Math.tan((angle / 2) * Math.PI / 180)
        // The cone runs on past the aim point when a venue surface is hit, so the depth test trims it
        // against the real stage/wall geometry instead of ending in a flat cap that floats or slices through it.
        const drawLength = length
        const drawRadius = drawLength * Math.tan((angle / 2) * Math.PI / 180)
        const on = f.intensity > 0 && !f.hideBeam && length > 0.01
        entry.body.position.set(origin.x, origin.y, origin.z)
        setFixtureModelTint(entry.body, selectedFixtureIds.includes(f.id))
        entry.dir.set(dir.x, dir.y, dir.z)
        entry.mesh.position.copy(entry.body.position)
        entry.aimLine.position.copy(entry.body.position)
        entry.aimLine.scale.set(1, 3, 1)
        entry.aimLine.visible = editable && selectedFixtureIds.includes(f.id)
        while (entry.beams.length < parts.length) { const beam = makeBeam(); entry.beams.push(beam); entry.mesh.add(beam); rig.add(beam.userData.pool as THREE.Mesh) }
        while (entry.beams.length > parts.length) {
          const beam = entry.beams.pop()!
          const pool = beam.userData.pool as THREE.Mesh
          entry.mesh.remove(beam)
          rig.remove(pool)
          ;(beam.material as THREE.Material).dispose()
          ;(pool.material as THREE.Material).dispose()
        }
        orient(entry)
        entry.mesh.updateMatrixWorld(true)
        entry.beams.forEach((beam, index) => {
          const part = parts[index]
          const pool = beam.userData.pool as THREE.Mesh
          beam.visible = on && part.opacity > 0
          pool.visible = beam.visible && hasPlane
          if (!beam.visible) return
          // Cells sit 9 canvas units apart, as in the 2D preview.
          beam.position.set((index - (parts.length - 1) / 2) * 9 * WORLD_PER_X, 0, 0)
          beam.scale.set(drawRadius, drawLength, drawRadius)
          const uniforms = (beam.material as THREE.ShaderMaterial).uniforms
          uniforms.uColor.value.set(part.color)
          uniforms.uOpacity.value = 0.28 * usePreview3DStore.getState().beamBrightness * part.opacity
          if (hasPlane) {
            const beamDir = new THREE.Vector3(dir.x, dir.y, dir.z).normalize()
            const cellOrigin = entry.mesh.localToWorld(beam.position.clone())
            const facing = beamDir.dot(surfaceNormal)
            const along = Math.abs(facing) > 0.05 ? surfacePoint.clone().sub(cellOrigin).dot(surfaceNormal) / facing : length
            const center = cellOrigin.clone().addScaledVector(beamDir, along).addScaledVector(surfaceNormal, 0.01)
            const tangent = beamDir.clone().addScaledVector(surfaceNormal, -facing)
            if (tangent.lengthSq() < 1e-6) tangent.set(1, 0, 0).addScaledVector(surfaceNormal, -surfaceNormal.x)
            tangent.normalize()
            const bitangent = new THREE.Vector3().crossVectors(surfaceNormal, tangent)
            pool.position.copy(center)
            pool.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(tangent, bitangent, surfaceNormal))
            const diameter = Math.max(0.3, radius * 1.8)
            pool.scale.set(diameter / Math.max(Math.abs(facing), 0.3), diameter, 1)
          }
          ;(pool.material as THREE.MeshBasicMaterial).color.set(part.color).multiplyScalar(0.7 * usePreview3DStore.getState().surfaceGlow * part.opacity)
          // Past the aim point the beam dies away softly, so where a surface clips it there is no hard bright edge.
          uniforms.uFadeStart.value = surfaceHit ? 0.5 : 2
          uniforms.uSoft.value = beamSoftness(cells.length >= 2 ? 'led-wash' : f.type)
        })
      }
      for (const [key, entry] of fixtureMeshes) {
        if (seen.has(key)) continue
        rig.remove(entry.mesh, entry.body, entry.aimLine)
        entry.aimLine.geometry.dispose()
        for (const beam of entry.beams) { (beam.material as THREE.Material).dispose(); const pool = beam.userData.pool as THREE.Mesh; rig.remove(pool); (pool.material as THREE.Material).dispose() }
        disposeFixtureModel(entry.body)
        fixtureMeshes.delete(key)
      }
      placeGizmo()
    }
    syncRef.current()

    let raf = 0
    const loop = () => { orbit.update(); renderer.render(scene, camera); raf = requestAnimationFrame(loop) }
    loop()
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      gizmo.dispose()
      disposeVenueGroup(venueGroup)
      marker.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose() })
      gizmoRef.current = null
      orbit.dispose()
      renderer.dispose()
      host.removeChild(renderer.domElement)
      syncRef.current = null
      houseRef.current = null
      cameraViewRef.current = null
    }
  }, [])

  useEffect(() => { houseRef.current?.(props.houseLevel) }, [props.houseLevel])
  useEffect(() => usePreview3DStore.subscribe((state, prev) => { if (state.surfaceGlow !== prev.surfaceGlow || state.beamBrightness !== prev.beamBrightness) syncRef.current?.() }), [])
  useEffect(() => { syncRef.current?.() }, [props.fixtures, props.trusses, props.stageObjects, props.venue, props.venueEditing, props.selectedVenueId, props.selectedVenuePoint, props.selectedVenueEdge, props.editable, props.selectedFixtureIds, props.selectedTrussIds, mode])

  const modes = [['translate', 'Move'], ['rotate', 'Aim'], ['target', 'Aim at point']] as const
  const modeIndex = modes.findIndex(([value]) => value === mode)
  return (
    <div ref={hostRef} className="absolute inset-0" data-testid="stage-3d-preview" title="Drag to orbit, scroll to zoom, right-drag to pan. Select an object and drag the arrows to move it.">
      {props.editable && (
        <div className="absolute left-2 top-2 z-20 flex items-center gap-1" data-testid="gizmo-mode">
          <button type="button" aria-pressed={props.venueEditing} aria-label={props.venueEditing ? 'Return to fixture editing' : 'Edit venue'} title={props.venueEditing ? 'Return to fixture editing' : 'Edit venue'} onClick={() => props.onVenueEditing(!props.venueEditing)} className="rounded border border-white/20 bg-black/60 px-2 py-1 text-xs font-semibold text-white">{props.venueEditing ? 'Venue editing' : 'Edit venue'}</button>
          {props.venueEditing && <>
            <button type="button" onClick={() => cameraViewRef.current?.('top')} className="rounded border border-white/20 bg-black/60 px-2 py-1 text-xs text-white">Top view</button>
            <button type="button" onClick={() => cameraViewRef.current?.('front')} className="rounded border border-white/20 bg-black/60 px-2 py-1 text-xs text-white">Front view</button>
          </>}
          {!props.venueEditing && <>
          <div role="radiogroup" aria-label="Gizmo mode" className="relative grid grid-cols-3 rounded-full border border-white/20 bg-black/60 p-0.5">
            <span aria-hidden className="absolute bottom-0.5 left-0.5 top-0.5 rounded-full bg-sky-500/70 transition-transform duration-150" style={{ width: 'calc((100% - 4px) / 3)', transform: `translateX(${modeIndex * 100}%)` }} />
            {modes.map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)} className={`relative z-10 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${mode === value ? 'text-white' : 'text-white/70 hover:text-white'}`}>{label}</button>
            ))}
          </div>
          {mode !== 'translate' && props.selectedFixtureIds.length > 0 && (
            <button type="button" data-testid="reset-aim" onClick={() => props.onCommit({ fixtures: {}, trusses: {}, aims: Object.fromEntries(props.selectedFixtureIds.map((id) => [id, null])) })} className="rounded border border-white/20 bg-black/60 px-2 py-1 text-xs text-white/80 hover:bg-black/80">Reset aim</button>
          )}
          </>}
        </div>
      )}
    </div>
  )
}
