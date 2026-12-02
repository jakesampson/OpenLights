// Cuelist canvas widget (Jake, 27 Nov 2026 — LightKey cuelist
// walkthrough): the empty placeholder, the step rows, the transport,
// the widget menu (New Cue / Renumber / New Group), the step inspector
// (Empty Cue + drag-in contents), the cuelist options, and the
// widget-scoped lifecycle (deleting the widget deletes its cues).
// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import React from 'react'
import { act } from 'react-dom/test-utils'
import { createRoot, type Root } from 'react-dom/client'
import App from '../src/renderer/src/App'
import { activeCueId, collectInlineCues, useShowStore } from '../src/renderer/src/stores/showStore'
import { migrateShow } from '../src/shared/migrations'
import type { ShowDef } from '../src/shared/types'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

;(window as unknown as { electronAPI: unknown }).electronAPI = {
  onMenuCommand: () => () => {},
  onAppQuitting: () => () => {},
  listShows: () => Promise.resolve([]),
  listOflProfiles: () => Promise.resolve([]),
  getDmxPorts: () => Promise.resolve([]),
  getDmxStatus: () => Promise.resolve({ connected: false, port: null, baudRate: 250000, lastFrameAt: null, frameCount: 0, universe: 1, error: null, mode: 'virtual' }),
  setChannels: vi.fn(),
  getChannels: () => Promise.resolve([]),
}
vi.stubGlobal('requestAnimationFrame', () => 1)
vi.stubGlobal('cancelAnimationFrame', vi.fn())

let container: HTMLDivElement | undefined
let root: Root | undefined

function renderInRoot(node: React.ReactElement) {
  const el = document.createElement('div')
  document.body.appendChild(el)
  container = el
  root = createRoot(el)
  act(() => { root.render(node) })
  return el
}

beforeEach(() => {
  container = undefined
  root = undefined
})

afterEach(() => {
  if (root) act(() => { root!.unmount() })
  if (container) container.remove()
})

const FIXTURES = [
  { id: 'w1', name: 'W1', type: 'rgba-4ch', channelStart: 1, channels: 4, group: 'Wash' },
  { id: 'w2', name: 'W2', type: 'rgba-4ch', channelStart: 5, channels: 4, group: 'Wash' },
]
const VIOLET = { id: 'preset-violet', name: 'Violet', category: 'color', fixtureValues: { w1: { red: 128, green: 0, blue: 255, intensity: 255 }, w2: { red: 128, green: 0, blue: 255, intensity: 255 } } }
// The preset sits in a NESTED palette folder (Inner Arc → Colors) while
// its fixtures sit in a DIFFERENT group ("Wash") — so a heading reading
// "Inner Arc" proves the folder rule (Jake, 28 Nov 2026), not the
// fixture group and not the immediate parent "Colors".
const PRESET_GROUPS = [
  { id: 'pg-inner', name: 'Inner Arc', parentId: null, exclusive: false, presetIds: [] },
  { id: 'pg-colors', name: 'Colors', parentId: 'pg-inner', exclusive: false, presetIds: ['preset-violet'] },
]
const CUE_VIOLET = { id: 'cue-violet', name: '001 Violet', presetIds: ['preset-violet'], fadeMs: 500 }
const CUE_BLUE = { id: 'cue-blue', name: '002 Blue', fixtureValues: { w1: { blue: 255, intensity: 200 } }, fadeMs: 500 }

function seedShow(cueLists: unknown[] = [{ id: 'list1', name: 'Sunday Set', steps: [{ id: 's1', cue: CUE_VIOLET, fadeMs: 500, holdMs: 0 }, { id: 's2', cue: CUE_BLUE, fadeMs: 500, holdMs: 0 }] }], controls: unknown[] = [], presets: unknown[] = [VIOLET]) {
  const state = useShowStore.getState()
  state.setShow(migrateShow({
    fixtures: FIXTURES,
    presets,
    presetGroups: PRESET_GROUPS,
    cueLists,
    livePages: [{ id: 'page1', name: 'Page', fadeMs: 0, controls, cueListWidgets: cueLists.length ? [{ id: 'w1', cueListId: 'list1', x: 20, y: 20, width: 480, height: 300 }] : [] }],
  } as unknown as ShowDef))
  act(() => { useShowStore.setState({ activeLivePageId: 'page1' }) })
}

function switchToLive() {
  const segment = Array.from(container!.querySelectorAll('.view-switch-segment')).find((el) => el.textContent?.includes('Live'))
  expect(segment).toBeTruthy()
  act(() => { segment!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  expect(container!.querySelector('[aria-label="Live page canvas"]')).toBeTruthy()
}

function widgetEl() {
  const widget = container!.querySelector('[data-cuelist-widget]')
  expect(widget, 'cuelist widget on the canvas').toBeTruthy()
  return widget as HTMLElement
}

function stepRow(name: string) {
  const row = [...widgetEl().querySelectorAll('div')].find((el) => el.getAttribute('aria-label') === name)
  expect(row, `step row "${name}"`).toBeTruthy()
  return row as HTMLElement
}

// A plain step click, mirroring the browser: pointerdown on the row
// (which selects the widget) then the click itself.
function clickStep(name: string, opts?: { shiftKey?: boolean }) {
  const row = stepRow(name)
  act(() => { row.dispatchEvent(new window.PointerEvent('pointerdown', { bubbles: true, button: 0 })) })
  act(() => { row.dispatchEvent(new window.MouseEvent('click', { bubbles: true, shiftKey: opts?.shiftKey ?? false })) })
}

function widgetButton(label: string) {
  const matches = [...widgetEl().querySelectorAll('button')].filter((b) => b.textContent?.includes(label) || b.getAttribute('aria-label')?.includes(label))
  expect(matches, `widget button containing "${label}"`).toHaveLength(1)
  return matches[0] as HTMLButtonElement
}

function clickWidgetButton(label: string) {
  act(() => { widgetButton(label).dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
}

function enterEditMode() {
  const edit = Array.from(container!.querySelectorAll('.live-page-edit')).find((el) => el.textContent?.trim() === 'Edit')
  expect(edit).toBeTruthy()
  act(() => { edit!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
  expect(useShowStore.getState().liveEditing).toBe(true)
}

function openWidgetMenu(stepName?: string) {
  const target = stepName ? stepRow(stepName) : widgetEl()
  act(() => { target.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, clientX: 100, clientY: 100 })) })
  const menu = container!.querySelector('[aria-label="Cuelist actions"]')
  expect(menu, 'cuelist widget menu').toBeTruthy()
  return menu as HTMLElement
}

function clickMenuItem(menu: HTMLElement, label: string) {
  const item = [...menu.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  expect(item, `menu item "${label}"`).toBeTruthy()
  act(() => { item!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
}

function inspectorEl() {
  const panel = container!.querySelector('[role="dialog"]')
  expect(panel, 'inspector panel').toBeTruthy()
  return panel as HTMLElement
}

describe('cuelist widget (LightKey walkthrough)', () => {
  it('empty widget: placeholder, columns, transport and Xfade all show', () => {
    seedShow([{ id: 'list1', name: 'Sunday Set', steps: [] }])
    renderInRoot(<App />)
    switchToLive()
    const widget = widgetEl()
    expect(widget.textContent).toContain('Cuelist')
    expect(widget.textContent).toContain('Use cuelists to recall lighting cues in a predefined order')
    expect(widget.textContent).toContain('About Cuelists')
    for (const header of ['Name', 'Hold Time', 'Fade Time', 'Xfade']) expect(widget.textContent).toContain(header)
    expect(widgetButton('Go').textContent).toBe('▶')
    expect(widgetButton('Pause cuelist').textContent).toBe('❚❚')
    expect(widgetButton('Pause cuelist').disabled).toBe(true)
    expect(widgetButton('Next cue').textContent).toBe('«')
    expect(widget.querySelector('input[aria-label="Xfade Sunday Set"]')).toBeTruthy()
    clickWidgetButton('About Cuelists')
    expect(widget.textContent).toContain('Right-click the cuelist and choose New Cue')
  })

  it('widget menu: New Cue creates auto-numbered cues and opens the step inspector', () => {
    seedShow([{ id: 'list1', name: 'Sunday Set', steps: [] }])
    renderInRoot(<App />)
    switchToLive()
    clickMenuItem(openWidgetMenu(), 'New Cue')
    expect(widgetEl().textContent).toContain('001 New Cue')
    expect(useShowStore.getState().cueLists[0].steps[0].cue.fadeMs).toBe(500)
    expect(useShowStore.getState().cueLists[0].steps[0].fadeMs).toBe(500)
    // The new cue's inspector appears beside the cuelist (guide p.191).
    const panel = inspectorEl()
    expect(panel.textContent).toContain('001 New Cue')
    expect(panel.textContent).toContain('Empty Cue')
    expect(panel.textContent).toContain('Drag presets, sequences and effects here')
    expect(panel.textContent).toContain('Hold Time')
    // Timing values live in inputs, so they are not in textContent.
    expect((panel.querySelector('[aria-label="Hold Time"]') as HTMLInputElement).value).toBe('')
    expect((panel.querySelector('[aria-label="Fade Time"]') as HTMLInputElement).value).toBe('00:00.5')
    act(() => { panel.querySelector('[aria-label="Close properties popup"]')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    clickMenuItem(openWidgetMenu(), 'New Cue')
    expect(widgetEl().textContent).toContain('002 New Cue')
  })

  it('widget menu in Edit mode: right-clicking the widget opens the canvas menu, not the cuelist menu (Jake, 28 Nov 2026)', () => {
    // CORRECTION (Jake, 28 Nov 2026): new cues are NOT added in Edit
    // mode — the earlier version of this test had it backwards. The
    // cuelist menu is a Live-mode menu; in Edit mode the click falls
    // through to the blank-canvas menu, which is the menu for moving,
    // duplicating and deleting page objects.
    seedShow([{ id: 'list1', name: 'Sunday Set', steps: [] }])
    renderInRoot(<App />)
    switchToLive()
    enterEditMode()
    const target = widgetEl()
    act(() => { target.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, clientX: 100, clientY: 100 })) })
    expect(container!.querySelector('[aria-label="Cuelist actions"]')).toBeNull()
    const canvasMenu = container!.querySelector('[aria-label="Live edit actions"]')
    expect(canvasMenu, 'blank-canvas menu').toBeTruthy()
    expect(canvasMenu!.textContent).toContain('New Button')
    expect(canvasMenu!.textContent).not.toContain('New Cue')
  })

  it('Xfade heading sits over the Xfade slider, not the step +/− column (Jake, 28 Nov 2026)', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    const widget = widgetEl()
    // The header row over the steps has no Xfade cell — that last column
    // is the step +/− buttons.
    const header = widget.querySelector('.grid.border-b')
    expect(header).toBeTruthy()
    expect(header!.textContent).toContain('Fade Time')
    expect(header!.textContent).not.toContain('Xfade')
    // The heading is the first child of the slider's column, directly
    // above the slider.
    const slider = widget.querySelector('[aria-label="Xfade Sunday Set"]')
    expect(slider).toBeTruthy()
    const column = slider!.closest('.w-8')
    expect(column).toBeTruthy()
    expect(column!.firstElementChild?.textContent).toBe('Xfade')
  })

  it('widget menu: New Cue inserts below the clicked step', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    clickMenuItem(openWidgetMenu('001 Violet'), 'New Cue')
    const names = [...widgetEl().querySelectorAll('div')].filter((el) => el.getAttribute('aria-label')?.includes('New Cue') || el.getAttribute('aria-label')?.includes('Violet') || el.getAttribute('aria-label')?.includes('Blue')).map((el) => el.getAttribute('aria-label'))
    expect(names[0]).toBe('001 Violet')
    expect(names[1]).toBe('003 New Cue')
    expect(names[2]).toBe('002 Blue')
  })

  it('step inspector: a cue with a preset shows its ROOT palette folder, dimmer and colour rows (Jake, 28 Nov 2026)', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    clickMenuItem(openWidgetMenu('001 Violet'), 'Get Info')
    const panel = inspectorEl()
    expect(panel.textContent).toContain('001 Violet')
    // The heading is the preset's ROOT palette folder ("Inner Arc") —
    // not the immediate parent ("Colors") and not the fixture group
    // ("Wash"), which is deliberately different in this seed.
    expect(panel.textContent).toContain('Inner Arc')
    expect(panel.textContent).not.toContain('Colors')
    expect(panel.textContent).not.toContain('Wash')
    expect(panel.textContent).toContain('100%')
    expect(panel.textContent).toContain('Violet')
    expect(panel.textContent).toContain('Hold Time')
    expect(panel.textContent).toContain('Fade Time')
    expect(panel.textContent).toContain('Modifiers')
    expect(panel.textContent).toContain('Live Triggers')
    // Per-row × removes the preset from the cue.
    const remove = panel.querySelector('[aria-label="Remove Violet from cue"]') as HTMLButtonElement
    expect(remove).toBeTruthy()
    act(() => { remove.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(inspectorEl().textContent).toContain('Empty Cue')
    expect(useShowStore.getState().cueLists[0].steps.find((s) => s.cue.id === 'cue-violet')?.cue.presetIds).toEqual([])
  })

  it('step inspector: a colour preset with no red shows a ● colour row, not ✛ (Jake, 2 Dec 2026)', () => {
    const presets = [
      { id: 'p-blue', name: 'Blue', category: 'color', fixtureValues: { w1: { blue: 255, intensity: 255 }, w2: { blue: 255, intensity: 255 } } },
      { id: 'p-green', name: 'Green', category: 'color', fixtureValues: { w1: { green: 255, intensity: 255 }, w2: { green: 255, intensity: 255 } } },
      { id: 'p-red', name: 'Red', category: 'color', fixtureValues: { w1: { red: 255, intensity: 255 }, w2: { red: 255, intensity: 255 } } },
      { id: 'p-dim', name: 'Dim Only', category: 'dimmer', fixtureValues: { w1: { intensity: 200 }, w2: { intensity: 200 } } },
      { id: 'p-bare', name: 'Bare', category: 'color', fixtureValues: { w1: {}, w2: {} } },
    ]
    const steps = presets.map((p, i) => ({ id: `s${i + 1}`, cue: { id: `cue-${p.id}`, name: `00${i + 1} ${p.name}`, presetIds: [p.id], fadeMs: 500 }, fadeMs: 500, holdMs: 0 }))
    seedShow([{ id: 'list1', name: 'Sunday Set', steps }], [], presets)
    renderInRoot(<App />)
    switchToLive()
    const contents = () => container!.querySelector('[aria-label="Cue contents"]') as HTMLElement
    const iconOf = (row: HTMLElement) => row.querySelector('span[aria-hidden="true"]') as HTMLElement
    const rowFor = (label: string) => {
      const row = [...contents().querySelectorAll('[role="listitem"]')].find((el) => el.textContent?.includes(label))
      expect(row, `contents row "${label}"`).toBeTruthy()
      return row as HTMLElement
    }
    const openStep = (name: string) => { clickMenuItem(openWidgetMenu(name), 'Get Info'); expect(inspectorEl().textContent).toContain(name) }

    // Blue: red 0, blue 255 — the old check only looked at red, so this
    // rendered ✛. It is a colour: ● in blue.
    openStep('001 Blue')
    const blue = iconOf(rowFor('Blue'))
    expect(blue.textContent).toBe('●')
    expect(blue.style.color).toBe('rgb(0, 0, 255)')
    // Green-only: the same shape, no red either.
    openStep('002 Green')
    const green = iconOf(rowFor('Green'))
    expect(green.textContent).toBe('●')
    expect(green.style.color).toBe('rgb(0, 255, 0)')
    // Red: worked before, still ● in red.
    openStep('003 Red')
    const red = iconOf(rowFor('Red'))
    expect(red.textContent).toBe('●')
    expect(red.style.color).toBe('rgb(255, 0, 0)')
    // Dimmer-only: no colour at all — a ☀ dimmer row, never ●.
    openStep('004 Dim Only')
    const dimRows = [...contents().querySelectorAll('[role="listitem"]')]
    expect(dimRows).toHaveLength(1)
    expect(iconOf(dimRows[0]).textContent).toBe('☀')
    // No colour channels and no intensity: the plain ✛ preset row.
    openStep('005 Bare')
    expect(iconOf(rowFor('Bare')).textContent).toBe('✛')
  })

  it('step click: with the list inspector open, clicking a step retargets the panel to that step’s cue (Jake, 2 Dec 2026)', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    // The panel is open on the cuelist itself (right-click the widget
    // background → Get Info).
    clickMenuItem(openWidgetMenu(), 'Get Info')
    expect(inspectorEl().textContent).toContain('Sunday Set')
    expect(inspectorEl().textContent).toContain('Loops')
    // A plain click on a step shows that step's cue Get Info — not the
    // list's. The step stays highlighted (single-click-select).
    clickStep('002 Blue')
    const panel = inspectorEl()
    expect(panel.textContent).toContain('002 Blue')
    expect(panel.textContent).toContain('Hold Time')
    expect(panel.textContent).toContain('Fade Time')
    expect(panel.textContent).not.toContain('Loops')
    expect(stepRow('002 Blue').className).toContain('bg-[#0A84FF]/30')
  })

  it('step click: with the panel closed, clicking a step opens it on that step’s cue (Jake, 2 Dec 2026)', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    // No step inspector is open yet — the only dialog is the Project Browser.
    expect(Array.from(container!.querySelectorAll('[role="dialog"]')).some((d) => d.textContent?.includes('001 Violet'))).toBe(false)
    clickStep('001 Violet')
    const panel = inspectorEl()
    expect(panel.textContent).toContain('001 Violet')
    expect(panel.textContent).toContain('Inner Arc')
    expect(panel.textContent).toContain('Violet')
    expect(panel.textContent).toContain('Hold Time')
  })

  it('step click: a Shift-click multi-select does not retarget the inspector (Jake, 2 Dec 2026)', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    clickMenuItem(openWidgetMenu(), 'Get Info')
    expect(inspectorEl().textContent).toContain('Loops')
    // Shift-click picks several steps at once, so no single cue's
    // inspector applies — the panel stays on the list, and both steps
    // end up highlighted.
    clickStep('001 Violet', { shiftKey: true })
    clickStep('002 Blue', { shiftKey: true })
    expect(inspectorEl().textContent).toContain('Loops')
    expect(inspectorEl().textContent).not.toContain('002 Blue')
    expect(stepRow('001 Violet').className).toContain('bg-[#0A84FF]/30')
    expect(stepRow('002 Blue').className).toContain('bg-[#0A84FF]/30')
  })

  it('step click: clicking the widget background does not retarget the inspector (Jake, 2 Dec 2026)', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    clickStep('001 Violet')
    expect(inspectorEl().textContent).toContain('001 Violet')
    // A click on the widget background (not a step row) leaves the
    // panel where it was — the background → LIST inspector routing is
    // the menu's Get Info, unchanged.
    act(() => { widgetEl().dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(inspectorEl().textContent).toContain('001 Violet')
  })

  it('button inspector: the cue’s presets sit under their root palette folder (Jake, 28 Nov 2026)', () => {
    seedShow(undefined, [{ id: 'btn-violet', name: 'Violet', type: 'push', x: 20, y: 20, cue: CUE_VIOLET }])
    renderInRoot(<App />)
    switchToLive()
    // Double-click opens the inspector in Edit mode only.
    enterEditMode()
    const button = container!.querySelector('[data-project-id="btn-violet"]') as HTMLElement
    expect(button).toBeTruthy()
    act(() => { button.dispatchEvent(new window.MouseEvent('dblclick', { bubbles: true })) })
    const panel = inspectorEl()
    expect(panel.textContent).toContain('Violet')
    const contents = panel.querySelector('[aria-label="Cue contents"]') as HTMLElement
    expect(contents).toBeTruthy()
    // The folder heading is the first row, above the preset row; the
    // child folder ("Colors") and the fixture group ("Wash") never appear.
    const rows = [...contents.children]
    expect(rows[0].tagName).toBe('P')
    expect(rows[0].textContent).toBe('Inner Arc')
    expect(rows[1].textContent).toContain('Violet')
    expect(contents.textContent).not.toContain('Colors')
    expect(contents.textContent).not.toContain('Wash')
  })

  it('clicking a button whose control has no presetIds list does not crash (probe, 28 Nov 2026)', () => {
    // The seed button carries an inline cue but no presetIds field (a
    // hand-written or older show file — migrateShow normalises cues,
    // not controls). Firing it used to throw "control.presetIds is not
    // iterable" in the output path and blank the whole app — the same
    // latent class the 27 Nov regression fix guarded in three places,
    // with more sites found by this probe (App output, presetPalette,
    // cueContents, effectiveIntensity).
    seedShow(undefined, [{ id: 'btn-violet', name: 'Violet', type: 'push', x: 20, y: 20, cue: CUE_VIOLET }])
    renderInRoot(<App />)
    switchToLive()
    const button = container!.querySelector('[data-project-id="btn-violet"]') as HTMLElement
    expect(button).toBeTruthy()
    // The firing element is the inner <button> (liveButtonDrag.test.tsx).
    const inner = button.querySelector('button') as HTMLButtonElement
    expect(inner).toBeTruthy()
    act(() => { inner.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true })) })
    expect(useShowStore.getState().activeLiveValues['btn-violet']).toBeGreaterThan(0)
    expect(container!.querySelector('[aria-label="Live page canvas"]')).toBeTruthy()
  })

  it('step rows: Hold shows — when unset, Fade shows 00:00.5, and the cells edit in place', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    expect(stepRow('001 Violet').textContent).toContain('—')
    expect(stepRow('001 Violet').textContent).toContain('00:00.5')
    const fadeCell = widgetEl().querySelector('[aria-label="Fade time for 001 Violet"]') as HTMLButtonElement
    act(() => { fadeCell.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    const input = widgetEl().querySelector('[aria-label="Fade time for 001 Violet"]') as HTMLInputElement
    expect(input.tagName).toBe('INPUT')
    // React's value tracker swallows a direct assignment — set through
    // the native setter, then blur to commit.
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setter.call(input, '00:01.0')
      input.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
    // React's onBlur listens for focusout (a plain blur event never
    // reaches it in jsdom) — the established pattern is focusout.
    act(() => { input.dispatchEvent(new window.FocusEvent('focusout', { bubbles: true })) })
    expect(useShowStore.getState().cueLists[0].steps[0].fadeMs).toBe(1000)
  })

  it('step rows: + adds below, − removes the step and sweeps its cue', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    clickWidgetButton('Add cue below 002 Blue')
    expect(widgetEl().textContent).toContain('003 New Cue')
    act(() => { (widgetEl().querySelector('[aria-label="Remove 002 Blue"]') as HTMLButtonElement).dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(widgetEl().textContent).not.toContain('002 Blue')
    expect(useShowStore.getState().cueLists[0].steps.find((s) => s.cue.id === 'cue-blue')).toBeUndefined()
  })

  it('transport icons follow state, and Pause holds the cue', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    expect(widgetButton('Go').textContent).toBe('▶')
    // At rest the third button is « — even with a next cue available
    // (Jake's screenshot 5.22.11: 001 current, 002 next, still «).
    expect(widgetButton('Next cue').textContent).toBe('«')
    clickWidgetButton('Go')
    expect(widgetButton('Stop cuelist').textContent).toBe('■')
    expect(widgetButton('Pause cuelist').disabled).toBe(false)
    expect(widgetButton('Next cue').textContent).toBe('«')
    clickWidgetButton('Pause cuelist')
    expect(useShowStore.getState().cuePaused).toBe(true)
    // While paused the button reads "Resume cuelist".
    clickWidgetButton('Resume cuelist')
    expect(useShowStore.getState().cuePaused).toBe(false)
    // Mid-crossfade the button flips to » (Jake's screenshot 5.22.44:
    // Xfade 58%): drag the Xfade slider halfway.
    const xfade = widgetEl().querySelector('[aria-label="Xfade Sunday Set"]') as HTMLInputElement
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!
    act(() => {
      setter.call(xfade, '0.5')
      xfade.dispatchEvent(new window.Event('change', { bubbles: true }))
    })
    expect(widgetButton('Next cue').textContent).toBe('»')
    // Clicking it while it shows » advances to the next cue.
    clickWidgetButton('Next cue')
    expect(activeCueId(useShowStore.getState())).toBe('cue-blue')
  })

  it('an unchecked cue is skipped by Go', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    const checkbox = widgetEl().querySelector('[aria-label="Include 002 Blue in playback"]') as HTMLInputElement
    act(() => { checkbox.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(useShowStore.getState().cueLists[0].steps[1].disabled).toBe(true)
    clickWidgetButton('Go')
    expect(activeCueId(useShowStore.getState())).toBe('cue-violet')
    // Next skips the unchecked cue: no next enabled cue, so playback
    // stops on Violet instead of landing on Blue.
    clickWidgetButton('Next cue')
    expect(useShowStore.getState().cuePlaying).toBe(false)
    expect(activeCueId(useShowStore.getState())).toBe('cue-violet')
  })

  it('widget menu: Renumber re-numbers from the first cue’s number', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    act(() => { useShowStore.getState().updateCue('cue-violet', { name: '010 Violet' }) })
    clickMenuItem(openWidgetMenu(), 'Renumber')
    expect(widgetEl().textContent).toContain('010 Violet')
    expect(widgetEl().textContent).toContain('011 Blue')
  })

  it('widget menu: Duplicate is greyed with nothing selected, enabled with a step selected', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    const menu = openWidgetMenu()
    const duplicate = [...menu.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Duplicate') as HTMLButtonElement
    expect(duplicate.disabled).toBe(true)
    expect(duplicate.title).toContain('No cue selected')
    // Select a step, reopen the menu: Duplicate is enabled, and it
    // copies the step in place with the next number (Guide ch.11,
    // p.189) — Jake's screenshot 7.10.50.
    act(() => { stepRow('001 Violet').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    const menu2 = openWidgetMenu('001 Violet')
    const duplicate2 = [...menu2.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Duplicate') as HTMLButtonElement
    expect(duplicate2.disabled).toBe(false)
    clickMenuItem(menu2, 'Duplicate')
    const state = useShowStore.getState()
    expect(state.cueLists[0].steps.map((s) => s.cue.name)).toEqual(['001 Violet', '003 New Cue', '002 Blue'])
    const copy = collectInlineCues(state.show, state.cueLists).find((c) => c.name === '003 New Cue')!
    expect(copy.id).not.toBe('cue-violet')
    expect(copy.presetIds).toEqual(['preset-violet'])
  })

  it('widget menu: New Group groups the selected steps', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    openWidgetMenu()
    act(() => { stepRow('001 Violet').dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    act(() => { stepRow('002 Blue').dispatchEvent(new window.MouseEvent('click', { bubbles: true, shiftKey: true })) })
    clickMenuItem(openWidgetMenu(), 'New Group From Selection')
    // The new group opens with its name input — Return commits it.
    const nameInput = widgetEl().querySelector('[aria-label="Group name"]') as HTMLInputElement
    expect(nameInput).toBeTruthy()
    act(() => { nameInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
    expect(widgetEl().textContent).toContain('New Group')
    expect(useShowStore.getState().cueLists[0].groups).toHaveLength(1)
    expect(useShowStore.getState().cueLists[0].steps.every((s) => s.groupId === useShowStore.getState().cueLists[0].groups![0].id)).toBe(true)
    // Collapsing the group hides its steps.
    const collapse = widgetEl().querySelector('[aria-label="Collapse New Group"]') as HTMLButtonElement
    act(() => { collapse.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(widgetEl().textContent).not.toContain('001 Violet')
  })

  it('widget menu: deleting the widget deletes its list and its cues', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    clickMenuItem(openWidgetMenu(), 'Delete')
    expect(useShowStore.getState().cueLists).toHaveLength(0)
    expect(collectInlineCues(useShowStore.getState().show, useShowStore.getState().cueLists)).toHaveLength(0)
    expect(container!.querySelector('[data-cuelist-widget]')).toBeNull()
  })

  it('list inspector: Get Info opens the cuelist options, and the widget carries no Edit button (Jake, 28 Nov 2026)', () => {
    // CORRECTION (Jake, 28 Nov 2026): LightKey's cuelist has NO Edit
    // button — the "Edit" in his screenshot was the Live view's Edit
    // button, not the widget's. The button (and the test that clicked
    // it) is gone; the list inspector opens via right-click → Get Info.
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    expect(widgetEl().querySelector('[aria-label^="Edit"]'), 'no Edit button on the widget').toBeNull()
    clickMenuItem(openWidgetMenu(), 'Get Info')
    const panel = inspectorEl()
    expect(panel.textContent).toContain('Sunday Set')
    expect(panel.textContent).toContain('Priority')
    expect(panel.textContent).toContain('Size')
    expect(panel.textContent).toContain('+ – buttons')
    expect(panel.textContent).toContain('Xfade slider')
    expect(panel.textContent).toContain('Loops')
    const loopCheckbox = [...panel.querySelectorAll('label')].find((l) => l.textContent?.includes('Loops'))!.querySelector('input') as HTMLInputElement
    act(() => { loopCheckbox.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(useShowStore.getState().cueLists[0].loop).toBe(true)
  })

  it('toolbar search shows the active cue’s name while a cue plays', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    const input = container!.querySelector('[aria-label="Search project input"]') as HTMLInputElement
    expect(input.placeholder).toBe('Search Project')
    clickWidgetButton('Go')
    expect(input.placeholder).toBe('001 Violet')
  })
})

describe('no background, no drag bar, drag from anywhere (Jake, 28 Nov 2026)', () => {
  function pointer(type: string, x: number, y: number, buttons = 1) {
    return new window.PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons, pointerId: 1 })
  }

  beforeEach(() => {
    // jsdom has no pointer capture — the widget takes it once a drag starts.
    Element.prototype.setPointerCapture = () => {}
    Element.prototype.releasePointerCapture = () => {}
  })

  it('blends into the panel: no background, no border, no title row in Live mode', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    const widget = widgetEl()
    expect(widget.className).not.toContain('bg-panel2')
    expect(widget.className).not.toContain('border-line')
    expect(widget.className).not.toContain('border-accent')
    expect(widget.textContent).not.toContain('Sunday Set')
    expect(widget.textContent).not.toContain('↕')
  })

  it('shows its outline only while selected in Edit mode', () => {
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    enterEditMode()
    expect(widgetEl().className).not.toContain('border-accent')
    act(() => { widgetEl().dispatchEvent(pointer('pointerdown', 100, 100)) })
    expect(widgetEl().className).toContain('border-accent')
  })

  it('does NOT drag the widget from a step row in Edit mode — the row drags onto the timeline instead, and a plain click still selects the cue', () => {
    // Timeline v1 (Jake, 2 Dec 2026): a cuelist step row is a drag
    // source for the timeline (it carries the step's cue), so a press
    // on it never arms a widget move — arming there would take
    // pointer capture and break the native drag. The widget still
    // drags from anywhere else on it, and a plain click on a row
    // still selects the step.
    seedShow()
    renderInRoot(<App />)
    switchToLive()
    enterEditMode()
    // The row is a timeline drag source, not a widget handle.
    const row = stepRow('001 Violet')
    expect(row.getAttribute('data-timeline-step')).toBe('s1')
    expect((row as HTMLElement).draggable).toBe(true)
    // Press on the step row and move past the threshold: the widget
    // does NOT move.
    act(() => { row.dispatchEvent(pointer('pointerdown', 100, 100)) })
    act(() => { widgetEl().dispatchEvent(pointer('pointermove', 200, 150)) })
    act(() => { widgetEl().dispatchEvent(pointer('pointerup', 200, 150, 0)) })
    const unmoved = useShowStore.getState().show!.livePages![0].cueListWidgets![0]
    expect(unmoved.x).toBe(20)
    expect(unmoved.y).toBe(20)
    // Press on the widget background (not a step row) and move the
    // same way: the widget moves, as before.
    act(() => { widgetEl().dispatchEvent(pointer('pointerdown', 100, 100)) })
    act(() => { widgetEl().dispatchEvent(pointer('pointermove', 200, 150)) })
    act(() => { widgetEl().dispatchEvent(pointer('pointerup', 200, 150, 0)) })
    const moved = useShowStore.getState().show!.livePages![0].cueListWidgets![0]
    expect(moved.x).toBe(120)
    expect(moved.y).toBe(70)
    // The click that follows the widget drag's pointerup is swallowed
    // (one shot), so the row under the pointer is not selected by it.
    act(() => { row.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(stepRow('001 Violet').className).not.toContain('bg-panel')
    // A plain click (no movement) on the other row selects it — the
    // selected row carries the selection-blue highlight (FIX 3, Jake,
    // 2 Dec 2026).
    const row2 = stepRow('002 Blue')
    act(() => { row2.dispatchEvent(pointer('pointerdown', 100, 100)) })
    act(() => { row2.dispatchEvent(pointer('pointerup', 100, 100, 0)) })
    act(() => { row2.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(stepRow('002 Blue').className).toContain('bg-[#0A84FF]/30')
  })

  it('Done enlarges a cuelist in free space to the full width, height unchanged', () => {
    // Jake, 28 Nov 2026 (refined rule): with no other objects the
    // cuelist counts as underneath, so Done grows it RIGHT to the
    // full width of the view — and the height stays exactly as placed.
    seedShow()
    // Move the widget to the bottom free space of a 1200x800 view.
    act(() => { useShowStore.getState().resizePageObjectTo({ type: 'list', id: 'w1' }, 20, 500, 480, 300) })
    renderInRoot(<App />)
    switchToLive()
    const viewport = container!.querySelector('[aria-label="Live canvas viewport"]') as HTMLElement
    Object.defineProperty(viewport, 'clientWidth', { value: 1200, configurable: true })
    Object.defineProperty(viewport, 'clientHeight', { value: 800, configurable: true })
    enterEditMode()
    const done = Array.from(container!.querySelectorAll('.live-page-edit')).find((el) => el.textContent?.trim() === 'Done')
    expect(done).toBeTruthy()
    act(() => { done!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(useShowStore.getState().liveEditing).toBe(false)
    const widget = useShowStore.getState().show!.livePages![0].cueListWidgets![0]
    expect(widget.width).toBe(1180)
    expect(widget.height).toBe(300)
  })
})

describe('LightKey minimum default (Jake, 28 Nov 2026)', () => {
  it('Insert Cuelist creates a 600x240 widget — LightKey\'s default size', () => {
    // Jake, 28 Nov 2026: LightKey's default cuelist is 600x240 and
    // its minimum is 600x180 (the resize tooltip in his 1.08pm
    // screenshot) — a fresh insert starts at the default, and the
    // user expands from there rather than shrinking.
    seedShow([], [])
    renderInRoot(<App />)
    switchToLive()
    enterEditMode()
    const canvas = container!.querySelector('[aria-label="Live page canvas"]') as HTMLElement
    expect(canvas, 'live canvas').toBeTruthy()
    act(() => { canvas.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 200 })) })
    const menu = container!.querySelector('[aria-label="Live edit actions"]')
    expect(menu, 'canvas menu').toBeTruthy()
    const item = [...menu!.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Insert Cuelist')
    expect(item, 'Insert Cuelist item').toBeTruthy()
    act(() => { item!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    const widgets = useShowStore.getState().show!.livePages![0].cueListWidgets!
    expect(widgets).toHaveLength(1)
    expect(widgets[0].width).toBe(600)
    expect(widgets[0].height).toBe(240)
    const el = widgetEl() as HTMLElement
    expect(el.style.width).toBe('600px')
    expect(el.style.height).toBe('240px')
    // The minimum widget still carries everything: the placeholder,
    // the transport and the Xfade column are all present, not clipped
    // away by the smaller height.
    expect(el.textContent).toContain('Cuelist')
    expect(el.querySelector('[aria-label="Go"]')).toBeTruthy()
    expect(el.querySelector('[aria-label="Pause cuelist"]')).toBeTruthy()
    expect(el.querySelector('[aria-label="Next cue"]')).toBeTruthy()
    expect(el.textContent).toContain('Xfade')
  })

  it('a cuelist resized below the LightKey minimum clamps to 600x180', () => {
    // The resize floor is the LightKey minimum on both dimensions —
    // a drag below it snaps back to 600 wide and 180 tall, and the
    // controls and step rows survive.
    seedShow()
    act(() => { useShowStore.getState().resizePageObjectTo({ type: 'list', id: 'w1' }, 20, 20, 400, 100) })
    renderInRoot(<App />)
    switchToLive()
    const el = widgetEl() as HTMLElement
    expect(el.style.width).toBe('600px')
    expect(el.style.height).toBe('180px')
    expect(el.querySelector('[aria-label="Go"]')).toBeTruthy()
    expect(el.querySelector('[aria-label="Pause cuelist"]')).toBeTruthy()
    expect(el.querySelector('[aria-label="Next cue"]')).toBeTruthy()
    expect(stepRow('001 Violet')).toBeTruthy()
    expect(stepRow('002 Blue')).toBeTruthy()
  })

  it('Done enlarges a cuelist underneath a row of buttons to full width, height unchanged', () => {
    // Jake, 28 Nov 2026 (screenshots 3 -> 4): a cuelist placed
    // underneath the row of cue buttons grows RIGHT to the full width
    // on Done; the height does not move.
    seedShow(undefined, [
      { id: 'b1', name: 'Red', type: 'push', presetIds: [], x: 20, y: 20 },
      { id: 'b2', name: 'Green', type: 'push', presetIds: [], x: 160, y: 20 },
    ])
    // Move the widget underneath the button row: its top (120) is
    // below the buttons' bottom edge (60).
    act(() => { useShowStore.getState().resizePageObjectTo({ type: 'list', id: 'w1' }, 20, 120, 600, 180) })
    renderInRoot(<App />)
    switchToLive()
    const viewport = container!.querySelector('[aria-label="Live canvas viewport"]') as HTMLElement
    Object.defineProperty(viewport, 'clientWidth', { value: 1200, configurable: true })
    Object.defineProperty(viewport, 'clientHeight', { value: 800, configurable: true })
    enterEditMode()
    const done = Array.from(container!.querySelectorAll('.live-page-edit')).find((el) => el.textContent?.trim() === 'Done')
    expect(done).toBeTruthy()
    act(() => { done!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(useShowStore.getState().liveEditing).toBe(false)
    const widget = useShowStore.getState().show!.livePages![0].cueListWidgets![0]
    expect(widget.width).toBe(1180)
    expect(widget.height).toBe(180)
  })

  it('Done leaves a cuelist on the line with the buttons exactly as placed', () => {
    // Jake, 28 Nov 2026 (screenshot 2 + the Orange button): a button
    // overlapping the cuelist's vertical band means no enlargement —
    // the cuelist stayed 600 wide.
    seedShow(undefined, [
      { id: 'b1', name: 'Orange', type: 'push', presetIds: [], x: 700, y: 20 },
    ])
    act(() => { useShowStore.getState().resizePageObjectTo({ type: 'list', id: 'w1' }, 20, 20, 600, 180) })
    renderInRoot(<App />)
    switchToLive()
    const viewport = container!.querySelector('[aria-label="Live canvas viewport"]') as HTMLElement
    Object.defineProperty(viewport, 'clientWidth', { value: 1200, configurable: true })
    Object.defineProperty(viewport, 'clientHeight', { value: 800, configurable: true })
    enterEditMode()
    const done = Array.from(container!.querySelectorAll('.live-page-edit')).find((el) => el.textContent?.trim() === 'Done')
    expect(done).toBeTruthy()
    act(() => { done!.dispatchEvent(new window.MouseEvent('click', { bubbles: true })) })
    expect(useShowStore.getState().liveEditing).toBe(false)
    const widget = useShowStore.getState().show!.livePages![0].cueListWidgets![0]
    expect(widget).toMatchObject({ x: 20, y: 20, width: 600, height: 180 })
  })
})
