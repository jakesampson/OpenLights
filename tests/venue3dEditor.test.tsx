// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import React from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import { PreviewEditPanel } from '../src/renderer/src/components/PreviewEditPanel'
import { defaultShow, useShowStore } from '../src/renderer/src/stores/showStore'
import { usePreview3DStore } from '../src/renderer/src/stores/preview3dStore'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
let container: HTMLDivElement
let root: Root

function click(label: string) {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent === label)
  if (!button) throw new Error(`Missing button ${label}`)
  act(() => { button.click() })
}

function input(label: string, value: string) {
  const element = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
  if (!element) throw new Error(`Missing input ${label}`)
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(element, value)
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

beforeEach(() => {
  useShowStore.getState().unlockApp('')
  useShowStore.getState().setShow(structuredClone(defaultShow))
  useShowStore.setState({ previewEditing: true })
  usePreview3DStore.getState().setView3d(true)
  usePreview3DStore.getState().setVenueEditing(true)
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => { root.render(<PreviewEditPanel />) })
})

afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  usePreview3DStore.getState().setVenueEditing(false)
  usePreview3DStore.getState().setView3d(false)
  useShowStore.getState().unlockApp('')
})

describe('3D venue editor', () => {
  it('adds a wall and edits its position, shape points and color', () => {
    click('Add wall')
    input('Position X', '8')
    const points = container.querySelector<HTMLSelectElement>('[aria-label="Shape point"]')!
    act(() => { points.value = '0'; points.dispatchEvent(new Event('change', { bubbles: true })) })
    input('Point height', '2')
    click('Add point after')
    const wall = useShowStore.getState().show!.venue3d!.objects.at(-1)!
    expect(wall.kind).toBe('wall')
    expect(wall.position.x).toBe(8)
    if (wall.kind !== 'wall') throw new Error('Expected wall')
    expect(wall.points[0].y).toBe(2)
    expect(wall.points).toHaveLength(5)
  })

  it('adds configurable seating and rejects invalid geometry', () => {
    click('Add seating')
    input('Rows', '3')
    input('Seats per row', '7')
    const seating = useShowStore.getState().show!.venue3d!.objects.at(-1)!
    expect(seating).toMatchObject({ kind: 'seating', rows: 3, seatsPerRow: 7 })
    input('Rows', '0')
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Invalid')
    expect(useShowStore.getState().show!.venue3d!.objects.at(-1)).toMatchObject({ rows: 3 })
  })

  it('does not allow venue edits while the project is locked', () => {
    act(() => { useShowStore.getState().lockApp('') })
    expect(container.textContent).toContain('Unlock the project')
    expect(container.querySelector('button')).toBeNull()
  })
})
