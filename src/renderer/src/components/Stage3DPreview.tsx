import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import type { FixtureDef, PreviewTruss, StageObject } from '@shared/types'
import { previewBeamAppearance, previewBeamVector } from '../lib/previewOutput'
import { beamCone, beamDirection3D, canvasToWorld, STAGE_DEPTH, WORLD_PER_X, worldToCanvas } from '../lib/preview3d'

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
  /** XYZ arrows only appear when the Preview is editable. */
  editable: boolean
  /** House lights, 0..1 (1 = the default venue brightness). */
  houseLevel: number
  selectedFixtureIds: string[]
  selectedTrussId: string | null
  onSelectFixtures: (ids: string[]) => void
  onSelectTruss: (id: string | null) => void
  onMoveFixtures: (positions: Record<string, CanvasPos>) => void
  onMoveTruss: (id: string, pos: CanvasPos) => void
}

const STAGE_WIDTH = 800 * WORLD_PER_X
const DECK_HEIGHT = 0.8

function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }))
  mesh.position.set(x, y, z)
  return mesh
}

const HOUSE_AMBIENT = 1.6, HOUSE_HEMI = 1.2, HOUSE_KEY = 1.4

function buildVenue(scene: THREE.Scene) {
  scene.add(box(STAGE_WIDTH + 12, 0.2, 60, 0x3a3a48, 0, -0.1, 18)) // hall floor
  scene.add(box(STAGE_WIDTH, DECK_HEIGHT, STAGE_DEPTH, 0x6a5a4c, 0, DECK_HEIGHT / 2 - DECK_HEIGHT, -STAGE_DEPTH / 2 + 1)) // stage deck
  scene.add(box(STAGE_WIDTH, 14, 0.3, 0x2a2a38, 0, 7, -STAGE_DEPTH + 1)) // back wall
  scene.add(box(0.3, 14, STAGE_DEPTH, 0x2a2a38, -STAGE_WIDTH / 2, 7, -STAGE_DEPTH / 2 + 1)) // wings
  scene.add(box(0.3, 14, STAGE_DEPTH, 0x2a2a38, STAGE_WIDTH / 2, 7, -STAGE_DEPTH / 2 + 1))
  // Audience: rows of seats with a head on each, centred on the stage.
  const seatGeo = new THREE.BoxGeometry(0.8, 0.9, 0.8)
  const headGeo = new THREE.SphereGeometry(0.22, 10, 8)
  const rows = 8, perRow = 18
  const seats = new THREE.InstancedMesh(seatGeo, new THREE.MeshStandardMaterial({ color: 0x8a3a5a, roughness: 0.95 }), rows * perRow)
  const heads = new THREE.InstancedMesh(headGeo, new THREE.MeshStandardMaterial({ color: 0xc09a82, roughness: 0.8 }), rows * perRow)
  const m = new THREE.Matrix4()
  let i = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < perRow; c++) {
      const aisle = c >= perRow / 2 ? 1.6 : 0
      const x = (c - perRow / 2 + 0.5) * 1.3 + aisle - 0.8
      const z = 7 + r * 1.8
      m.setPosition(x, 0.45, z)
      seats.setMatrixAt(i, m)
      m.setPosition(x, 1.2, z)
      heads.setMatrixAt(i, m)
      i++
    }
  }
  scene.add(seats, heads)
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
  const hostRef = useRef<HTMLDivElement>(null)
  const propsRef = useRef(props)
  propsRef.current = props
  const syncRef = useRef<(() => void) | null>(null)
  const houseRef = useRef<((level: number) => void) | null>(null)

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
    const houseLights = buildVenue(scene)
    houseRef.current = (level) => {
      houseLights.ambient.intensity = HOUSE_AMBIENT * level
      houseLights.hemi.intensity = HOUSE_HEMI * level
      houseLights.key.intensity = HOUSE_KEY * level
    }
    houseRef.current(propsRef.current.houseLevel)
    const objectsGroup = new THREE.Group()
    const rig = new THREE.Group()
    scene.add(objectsGroup, rig)
    const coneGeo = new THREE.ConeGeometry(1, 1, 28, 1, true).translate(0, -0.5, 0)
    const fixtureMeshes = new Map<string, { mesh: THREE.Mesh; body: THREE.Mesh; fixtureId: string }>()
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

    let dragging = false
    let dragStart = new THREE.Vector3()
    let moving: Array<{ obj: THREE.Object3D; extra?: THREE.Object3D; start: THREE.Vector3; key: string }> = []

    const selectedTargets = () => {
      const p = propsRef.current
      const targets: typeof moving = []
      if (p.selectedTrussId && trussMeshes.has(p.selectedTrussId)) {
        const t = trussMeshes.get(p.selectedTrussId)!
        targets.push({ obj: t.mesh, start: t.mesh.position.clone(), key: p.selectedTrussId })
      } else {
        for (const [key, entry] of fixtureMeshes) {
          if (p.selectedFixtureIds.includes(entry.fixtureId)) targets.push({ obj: entry.body, extra: entry.mesh, start: entry.body.position.clone(), key })
        }
      }
      return targets
    }

    const placeGizmo = () => {
      const p = propsRef.current
      const targets = selectedTargets()
      const show = p.editable && targets.length > 0
      gizmo.enabled = show
      gizmoHelper.visible = show
      if (show) {
        const centre = new THREE.Vector3()
        for (const t of targets) centre.add(t.obj.position)
        pivot.position.copy(centre.divideScalar(targets.length))
      }
    }

    gizmo.addEventListener('dragging-changed', (event) => {
      const active = Boolean((event as unknown as { value: boolean }).value)
      orbit.enabled = !active
      if (active) {
        dragging = true
        dragStart = pivot.position.clone()
        moving = selectedTargets()
        return
      }
      if (!dragging) return
      dragging = false
      const p = propsRef.current
      if (p.selectedTrussId && moving[0]) {
        const pos = moving[0].obj.position
        p.onMoveTruss(moving[0].key, worldToCanvas(pos.x, pos.y, pos.z))
      } else if (moving.length) {
        p.onMoveFixtures(Object.fromEntries(moving.map((m) => [m.key, worldToCanvas(m.obj.position.x, m.obj.position.y, m.obj.position.z)])))
      }
      moving = []
    })
    gizmo.addEventListener('objectChange', () => {
      const delta = pivot.position.clone().sub(dragStart)
      for (const m of moving) {
        m.obj.position.copy(m.start).add(delta)
        m.extra?.position.copy(m.obj.position)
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
      if (!start || !p.editable || dragging || event.button !== 0) return
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
      const rect = renderer.domElement.getBoundingClientRect()
      raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera)
      const pickables = [...[...fixtureMeshes.values()].map((e) => e.body), ...[...trussMeshes.values()].map((t) => t.mesh)]
      const hit = raycaster.intersectObjects(pickables, false)[0]?.object
      if (!hit) { p.onSelectFixtures([]); p.onSelectTruss(null); return }
      if (hit.userData.trussId) { p.onSelectTruss(hit.userData.trussId as string); return }
      const id = hit.userData.fixtureId as string
      p.onSelectTruss(null)
      p.onSelectFixtures(event.shiftKey ? (p.selectedFixtureIds.includes(id) ? p.selectedFixtureIds.filter((x) => x !== id) : [...p.selectedFixtureIds, id]) : [id])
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
      const { fixtures: fx, trusses: tr, stageObjects: so, selectedFixtureIds, selectedTrussId } = propsRef.current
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
        entry.mesh.position.set(c.x, c.y, c.z)
        entry.mesh.rotation.z = -(t.rotation * Math.PI) / 180
        ;(entry.mesh.material as THREE.MeshStandardMaterial).color.set(t.id === selectedTrussId ? SELECTED_COLOR : TRUSS_COLOR)
      }
      for (const [id, entry] of trussMeshes) {
        if (seenTrusses.has(id)) continue
        rig.remove(entry.mesh)
        entry.mesh.geometry.dispose()
        trussMeshes.delete(id)
      }

      const seen = new Set<string>()
      for (const f of fx) {
        seen.add(f.key)
        let entry = fixtureMeshes.get(f.key)
        if (!entry) {
          const mesh = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
          mesh.raycast = () => {}
          const body = box(0.6, 0.6, 0.6, BODY_COLOR, 0, 0, 0)
          body.userData.fixtureId = f.id
          rig.add(mesh, body)
          entry = { mesh, body, fixtureId: f.id }
          fixtureMeshes.set(f.key, entry)
        }
        const origin = canvasToWorld(f.pos.x, f.pos.y, f.pos.z ?? 0)
        const vec = previewBeamVector(f, f.values, f.pos)
        const appearance = previewBeamAppearance(f, f.pos, f.color, f.values)
        const dir = beamDirection3D(vec.direction, vec.lengthFactor)
        const angle = typeof f.previewBeam?.beamAngle === 'number' ? f.previewBeam.beamAngle : 21
        const { length, radius } = beamCone(f.intensity, angle)
        const on = f.intensity > 0 && !f.hideBeam && length > 0.01
        entry.body.position.set(origin.x, origin.y, origin.z)
        ;(entry.body.material as THREE.MeshStandardMaterial).color.set(selectedFixtureIds.includes(f.id) ? SELECTED_COLOR : BODY_COLOR)
        entry.mesh.visible = on
        if (on) {
          entry.mesh.position.set(origin.x, origin.y, origin.z)
          entry.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(dir.x, dir.y, dir.z).normalize())
          entry.mesh.scale.set(radius * appearance.widthFactor, length, radius * appearance.widthFactor)
          ;(entry.mesh.material as THREE.MeshBasicMaterial).color.set(appearance.color)
        }
      }
      for (const [key, entry] of fixtureMeshes) {
        if (seen.has(key)) continue
        rig.remove(entry.mesh, entry.body)
        ;(entry.mesh.material as THREE.Material).dispose()
        ;(entry.body.material as THREE.Material).dispose()
        entry.body.geometry.dispose()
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
      orbit.dispose()
      renderer.dispose()
      host.removeChild(renderer.domElement)
      syncRef.current = null
      houseRef.current = null
    }
  }, [])

  useEffect(() => { houseRef.current?.(props.houseLevel) }, [props.houseLevel])
  useEffect(() => { syncRef.current?.() }, [props.fixtures, props.trusses, props.stageObjects, props.editable, props.selectedFixtureIds, props.selectedTrussId])

  return <div ref={hostRef} className="absolute inset-0" data-testid="stage-3d-preview" title="Drag to orbit, scroll to zoom, right-drag to pan. In edit mode click a light or truss, then drag an arrow to move it on one axis." />
}
