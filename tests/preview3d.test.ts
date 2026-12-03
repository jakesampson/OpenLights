import { describe, expect, it } from 'vitest'
import { beamCone, beamDirection3D, canvasToWorld, worldToCanvas } from '../src/renderer/src/lib/preview3d'

describe('3D preview mapping', () => {
  it('centres the canvas and lifts truss fixtures above the deck', () => {
    expect(canvasToWorld(400, 300)).toEqual({ x: 0, y: 0, z: 0 })
    expect(canvasToWorld(400, 80).y).toBeGreaterThan(5)
    expect(canvasToWorld(400, 340).y).toBe(0)
  })
  it('points a straight-down beam down and a foreshortened beam at the audience', () => {
    const down = beamDirection3D(0, 1)
    expect(down.y).toBeCloseTo(-1); expect(down.z).toBeCloseTo(0)
    const toward = beamDirection3D(0, 0)
    expect(toward.z).toBeCloseTo(1)
    expect(beamDirection3D(90, 1).x).toBeCloseTo(-1)
  })
  it('scales the cone with the dimmer and beam angle', () => {
    expect(beamCone(0, 21).length).toBe(0)
    expect(beamCone(255, 40).radius).toBeGreaterThan(beamCone(255, 20).radius)
  })
  it('round-trips canvas positions through world space, keeping depth', () => {
    const w = canvasToWorld(250, 120, 3.5)
    expect(worldToCanvas(w.x, w.y, w.z)).toEqual({ x: 250, y: 120, z: 3.5 })
    expect(worldToCanvas(0, 5, 0)).not.toHaveProperty('z')
    expect(worldToCanvas(1000, -5, 500)).toEqual({ x: 800, y: 340, z: 40 })
  })
})
