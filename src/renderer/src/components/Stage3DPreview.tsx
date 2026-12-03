import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { FixtureDef, PreviewTruss, StageObject } from '@shared/types'
import { previewBeamAppearance, previewBeamVector } from '../lib/previewOutput'
import { beamCone, beamDirection3D, canvasToWorld, STAGE_DEPTH, WORLD_PER_X } from '../lib/preview3d'

export interface Preview3DFixture extends FixtureDef {
  key: string
  pos: { x: number; y: number }
  intensity: number
  color: string
  values: Record<string, number>
}

interface Props { fixtures: Preview3DFixture[]; trusses: PreviewTruss[]; stageObjects: StageObject[] }

const STAGE_WIDTH = 800 * WORLD_PER_X
const DECK_HEIGHT = 0.8

function box(w: number, h: number, d: number, color: number, x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.9 }))
  mesh.position.set(x, y, z)
  return mesh
}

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
  scene.add(new THREE.AmbientLight(0x8890b0, 1.6), new THREE.HemisphereLight(0xaab4ff, 0x443322, 1.2))
  const key = new THREE.DirectionalLight(0xffffff, 1.4)
  key.position.set(6, 14, 22)
  scene.add(key)
}

function buildStageSet(group: THREE.Group, trusses: PreviewTruss[], objects: StageObject[]) {
  for (const t of trusses) {
    const c = canvasToWorld(t.x, t.y)
    const w = t.width * WORLD_PER_X
    const mesh = box(t.shape === 'straight' ? w : Math.max(w, 0.3), 0.25, 0.25, 0xd0d4de, c.x, c.y, 0)
    mesh.rotation.z = -(t.rotation * Math.PI) / 180
    group.add(mesh)
  }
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

export function Stage3DPreview({ fixtures, trusses, stageObjects }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const stateRef = useRef<{ sync: (p: Props) => void } | null>(null)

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
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(0, 3.5, 0)
    controls.maxPolarAngle = Math.PI * 0.52
    controls.update()
    buildVenue(scene)
    const setGroup = new THREE.Group()
    const beams = new THREE.Group()
    scene.add(setGroup, beams)
    const coneGeo = new THREE.ConeGeometry(1, 1, 28, 1, true).translate(0, -0.5, 0)
    const meshes = new Map<string, { mesh: THREE.Mesh; body: THREE.Mesh }>()

    const resize = () => {
      const w = Math.max(host.clientWidth, 1), h = Math.max(host.clientHeight, 1)
      renderer.setSize(w, h)
      camera.aspect = w / h
      camera.updateProjectionMatrix()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(host)

    stateRef.current = {
      sync: ({ fixtures: fx, trusses: tr, stageObjects: so }) => {
        setGroup.clear()
        buildStageSet(setGroup, tr, so)
        const seen = new Set<string>()
        for (const f of fx) {
          seen.add(f.key)
          let entry = meshes.get(f.key)
          if (!entry) {
            const mesh = new THREE.Mesh(coneGeo, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }))
            const body = box(0.5, 0.5, 0.5, 0x555560, 0, 0, 0)
            beams.add(mesh, body)
            entry = { mesh, body }
            meshes.set(f.key, entry)
          }
          const origin = canvasToWorld(f.pos.x, f.pos.y)
          const vec = previewBeamVector(f, f.values, f.pos)
          const appearance = previewBeamAppearance(f, f.pos, f.color, f.values)
          const dir = beamDirection3D(vec.direction, vec.lengthFactor)
          const angle = typeof f.previewBeam?.beamAngle === 'number' ? f.previewBeam.beamAngle : 21
          const { length, radius } = beamCone(f.intensity, angle)
          const on = f.intensity > 0 && !f.hideBeam && length > 0.01
          entry.body.position.set(origin.x, origin.y, 0)
          entry.mesh.visible = on
          if (on) {
            entry.mesh.position.set(origin.x, origin.y, 0)
            entry.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(dir.x, dir.y, dir.z).normalize())
            entry.mesh.scale.set(radius * appearance.widthFactor, length, radius * appearance.widthFactor)
            ;(entry.mesh.material as THREE.MeshBasicMaterial).color.set(appearance.color)
          }
        }
        for (const [key, entry] of meshes) {
          if (seen.has(key)) continue
          beams.remove(entry.mesh, entry.body)
          ;(entry.mesh.material as THREE.Material).dispose()
          meshes.delete(key)
        }
      }
    }
    let raf = 0
    const loop = () => { controls.update(); renderer.render(scene, camera); raf = requestAnimationFrame(loop) }
    loop()
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
      controls.dispose()
      renderer.dispose()
      host.removeChild(renderer.domElement)
      stateRef.current = null
    }
  }, [])

  useEffect(() => { stateRef.current?.sync({ fixtures, trusses, stageObjects }) }, [fixtures, trusses, stageObjects])

  return <div ref={hostRef} className="absolute inset-0" data-testid="stage-3d-preview" title="Drag to orbit, scroll to zoom, right-drag to pan" />
}
