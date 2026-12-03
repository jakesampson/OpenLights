import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js'
import type { FixtureDef, PreviewTruss, StageObject } from '@shared/types'
import { previewBeamAppearance, previewBeamVector } from '../lib/previewOutput'
import { panTiltRange, channelToDegrees } from '../lib/calibration'
import { aimAt, aimedBeamDirection, beamCone, beamDirection3D, canvasToWorld, hungFixtureKeys, normalizeAim, STAGE_DEPTH, WORLD_PER_X, worldToCanvas, type Vec3 } from '../lib/preview3d'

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
  selectedTrussIds: string[]
  onSelect: (selection: { fixtureIds: string[]; trussIds: string[] }) => void
  /** One edit: moved fixture instances (by instance key), moved trusses (by id)
   *  and new fixture aims (by fixture id; null clears the aim). */
  onCommit: (change: { fixtures: Record<string, CanvasPos>; trusses: Record<string, CanvasPos>; aims: Record<string, Vec3 | null> }) => void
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
  const [mode, setMode] = useState<'translate' | 'rotate' | 'target'>('translate')
  const modeRef = useRef(mode)
  modeRef.current = mode
  const gizmoRef = useRef<TransformControls | null>(null)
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
    const fixtureMeshes = new Map<string, { mesh: THREE.Mesh; body: THREE.Mesh; aimLine: THREE.Line; fixtureId: string; dir: THREE.Vector3; beamOn: boolean }>()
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
    const orient = (entry: { mesh: THREE.Mesh; aimLine: THREE.Line; dir: THREE.Vector3 }) => {
      const q = new THREE.Quaternion().setFromUnitVectors(Y_DOWN, entry.dir.clone().normalize())
      entry.mesh.quaternion.copy(q)
      entry.aimLine.quaternion.copy(q)
    }

    type Moving = { obj: THREE.Object3D; extra: THREE.Object3D[]; start: THREE.Vector3; key: string; kind: 'fixture' | 'truss'; entry?: ReturnType<typeof fixtureMeshes.get> }
    let dragging = false
    let dragStart = new THREE.Vector3()
    let moving: Moving[] = []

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
      const carried = new Set(rotating ? [] : hungFixtureKeys(p.fixtures, p.trusses.filter((t) => trussIds.includes(t.id))))
      for (const [key, entry] of fixtureMeshes) {
        if (selected.has(entry.fixtureId) || carried.has(key)) {
          targets.push({ obj: entry.body, extra: [entry.mesh, entry.aimLine], start: entry.body.position.clone(), key, kind: 'fixture', entry })
        }
      }
      return targets
    }

    const placeGizmo = () => {
      const p = propsRef.current
      const targets = selectedTargets()
      const show = p.editable && targets.length > 0
      const targeting = modeRef.current === 'target'
      gizmo.setMode(modeRef.current === 'rotate' ? 'rotate' : 'translate')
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
        moving = selectedTargets()
        for (const m of moving) if (m.entry) m.start.copy(m.obj.position)
        return
      }
      if (!dragging) return
      dragging = false
      const change = { fixtures: {} as Record<string, CanvasPos>, trusses: {} as Record<string, CanvasPos>, aims: {} as Record<string, Vec3 | null> }
      if (modeRef.current !== 'translate') {
        for (const m of moving) if (m.entry) change.aims[m.entry.fixtureId] = normalizeAim(m.entry.dir)
      } else {
        for (const m of moving) {
          const pos = worldToCanvas(m.obj.position.x, m.obj.position.y, m.obj.position.z)
          if (m.kind === 'truss') change.trusses[m.key] = pos
          else change.fixtures[m.key] = pos
        }
      }
      moving = []
      propsRef.current.onCommit(change)
    })
    const startDirs = new Map<string, THREE.Vector3>()
    gizmo.addEventListener('mouseDown', () => { startDirs.clear(); for (const m of selectedTargets()) if (m.entry) startDirs.set(m.key, m.entry.dir.clone()) })
    gizmo.addEventListener('objectChange', () => {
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
      if (!start || !p.editable || dragging || event.button !== 0) return
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 4) return
      const rect = renderer.domElement.getBoundingClientRect()
      raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera)
      const pickables = [...[...fixtureMeshes.values()].map((e) => e.body), ...[...trussMeshes.values()].map((t) => t.mesh)]
      const hit = raycaster.intersectObjects(pickables, false)[0]?.object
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
        ;(entry.mesh.material as THREE.MeshStandardMaterial).color.set(selectedTrussIds.includes(t.id) ? SELECTED_COLOR : TRUSS_COLOR)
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
          const aimLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]), new THREE.LineBasicMaterial({ color: 0xffd34d }))
          aimLine.raycast = () => {}
          rig.add(mesh, body, aimLine)
          entry = { mesh, body, aimLine, fixtureId: f.id, dir: new THREE.Vector3(0, -1, 0), beamOn: false }
          fixtureMeshes.set(f.key, entry)
        }
        const origin = canvasToWorld(f.pos.x, f.pos.y, f.pos.z ?? 0)
        const vec = previewBeamVector(f, f.values, f.pos)
        const appearance = previewBeamAppearance(f, f.pos, f.color, f.values)
        let dir: Vec3
        if (f.aim3d) {
          const range = panTiltRange(f)
          dir = aimedBeamDirection(f.aim3d, typeof f.values.pan === 'number' ? channelToDegrees(range.pan, f.values.pan) : 0, typeof f.values.tilt === 'number' ? channelToDegrees(range.tilt, f.values.tilt) : 0)
        } else dir = beamDirection3D(vec.direction, vec.lengthFactor)
        const angle = typeof f.previewBeam?.beamAngle === 'number' ? f.previewBeam.beamAngle : 21
        const { length, radius } = beamCone(f.intensity, angle)
        const on = f.intensity > 0 && !f.hideBeam && length > 0.01
        entry.body.position.set(origin.x, origin.y, origin.z)
        ;(entry.body.material as THREE.MeshStandardMaterial).color.set(selectedFixtureIds.includes(f.id) ? SELECTED_COLOR : BODY_COLOR)
        entry.dir.set(dir.x, dir.y, dir.z)
        entry.mesh.position.copy(entry.body.position)
        entry.aimLine.position.copy(entry.body.position)
        entry.aimLine.scale.set(1, 3, 1)
        entry.aimLine.visible = editable && selectedFixtureIds.includes(f.id)
        entry.mesh.visible = on
        orient(entry)
        if (on) {
          entry.mesh.scale.set(radius * appearance.widthFactor, length, radius * appearance.widthFactor)
          ;(entry.mesh.material as THREE.MeshBasicMaterial).color.set(appearance.color)
        }
      }
      for (const [key, entry] of fixtureMeshes) {
        if (seen.has(key)) continue
        rig.remove(entry.mesh, entry.body, entry.aimLine)
        entry.aimLine.geometry.dispose()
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
      marker.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose() })
      gizmoRef.current = null
      orbit.dispose()
      renderer.dispose()
      host.removeChild(renderer.domElement)
      syncRef.current = null
      houseRef.current = null
    }
  }, [])

  useEffect(() => { houseRef.current?.(props.houseLevel) }, [props.houseLevel])
  useEffect(() => { syncRef.current?.() }, [props.fixtures, props.trusses, props.stageObjects, props.editable, props.selectedFixtureIds, props.selectedTrussIds, mode])

  const modes = [['translate', 'Move'], ['rotate', 'Aim'], ['target', 'Aim at point']] as const
  const modeIndex = modes.findIndex(([value]) => value === mode)
  return (
    <div ref={hostRef} className="absolute inset-0" data-testid="stage-3d-preview" title="Drag to orbit, scroll to zoom, right-drag to pan. In edit mode click a light or truss (Shift to add more), then drag an arrow to move it or a ring to aim a light. Aim at point points every selected light at a target you drag or click on the stage.">
      {props.editable && (
        <div className="absolute left-2 top-2 z-20 flex items-center gap-1" data-testid="gizmo-mode">
          <div role="radiogroup" aria-label="Gizmo mode" className="relative grid grid-cols-3 rounded-full border border-white/20 bg-black/60 p-0.5">
            <span aria-hidden className="absolute bottom-0.5 left-0.5 top-0.5 rounded-full bg-sky-500/70 transition-transform duration-150" style={{ width: 'calc((100% - 4px) / 3)', transform: `translateX(${modeIndex * 100}%)` }} />
            {modes.map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={mode === value} onClick={() => setMode(value)} className={`relative z-10 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${mode === value ? 'text-white' : 'text-white/70 hover:text-white'}`}>{label}</button>
            ))}
          </div>
          {mode !== 'translate' && props.selectedFixtureIds.length > 0 && (
            <button type="button" data-testid="reset-aim" onClick={() => props.onCommit({ fixtures: {}, trusses: {}, aims: Object.fromEntries(props.selectedFixtureIds.map((id) => [id, null])) })} className="rounded border border-white/20 bg-black/60 px-2 py-1 text-xs text-white/80 hover:bg-black/80">Reset aim</button>
          )}
        </div>
      )}
    </div>
  )
}
