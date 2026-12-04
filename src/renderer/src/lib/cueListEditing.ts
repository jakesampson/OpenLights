import { canParentGroup } from './fixtureGroups'
import type { CueDef, CueListDef, CueListGroupDef, CueStepDef } from '@shared/types'

/** The next auto-numbered cue name for a cuelist (Guide ch.11, p.189:
 *  "When you add a new cue or duplicate a cue, Lightkey automatically
 *  increments the new cue's number" — "001 New Cue", "002 New Cue",
 *  …). The number is the highest leading number among the list's step
 *  cues plus one, zero-padded to three digits; a fresh list starts at
 *  001. The step IS its cue now (Jake, 27 Nov 2026 — inline cues), so
 *  the names are read off the steps themselves. */
export function nextListCueName(list: CueListDef): string {
  let max = 0
  for (const step of list.steps) {
    const match = /^(\d+)\b/.exec(step.cue.name)
    if (match) max = Math.max(max, Number(match[1]))
  }
  return `${String(max + 1).padStart(3, '0')} New Cue`
}

/** Split a cue name into its leading number (if any) and the rest of
 *  the name: "001 New Cue" → [1, "New Cue"]; "My cue" → [null, "My cue"]. */
export function splitCueNumber(name: string): [number | null, string] {
  const match = /^(\d+)\s+(.*)$/.exec(name.trim())
  if (!match) return [null, name]
  return [Number(match[1]), match[2]]
}

/** Renumber cues (Guide ch.11, p.195): rename the first cue to set
 *  where the numbers begin, select the cues to renumber, then Renumber
 *  adds increasing numbers before the names (or updates existing
 *  ones). Pure: returns the new cue names keyed by step id (and cue
 *  id, for callers that address the cue) for the given steps, in list
 *  order, starting from the first step's leading number (or 1 when it
 *  has none). The rename lands on the step's own cue — a cue shared
 *  with a button or another list is NOT renamed with it any more
 *  (Jake, 27 Nov 2026 — inline copies are separate). */
export function renumberCueNames(
  steps: CueStepDef[]
): { stepId: string; cueId: string; name: string }[] {
  if (!steps.length) return []
  const [start] = splitCueNumber(steps[0].cue.name)
  let next = start ?? 1
  return steps.map((step) => {
    const [, rest] = splitCueNumber(step.cue.name)
    const name = `${String(next).padStart(3, '0')} ${rest || 'New Cue'}`
    next += 1
    return { stepId: step.id, cueId: step.cue.id, name }
  })
}

/** Insert a new empty group below the given step (or at the end when
 *  no step is given), returning the new group and the updated groups
 *  array. The group's place in the widget is recorded by `afterStepId`
 *  (the step it was inserted below; null = the top of the list,
 *  undefined = the end) — an empty group has no member steps to anchor
 *  it, so the anchor is what puts its header in the right place. */
export function addCueListGroup(
  list: CueListDef,
  name: string,
  makeId: () => string,
  afterStepId?: string | null
): { groups: CueListGroupDef[]; group: CueListGroupDef } {
  const group: CueListGroupDef = { id: makeId(), name: name.trim() || 'New Group', afterStepId: afterStepId ?? undefined }
  return { groups: [...(list.groups ?? []), group], group }
}

export type CuelistDisplayItem =
  | { kind: 'group'; group: CueListGroupDef; depth: number }
  | { kind: 'step'; step: CueStepDef; depth: number }

/** The widget's display order: steps in list order, with each group's
 *  header emitted before its first member step (or at its `afterStepId`
 *  anchor when the group is empty). A group's depth is its nesting
 *  depth (parent groups first at the same anchor). Playback order is
 *  unaffected — groups are only an overview. */
export function orderedCuelistItems(list: CueListDef): CuelistDisplayItem[] {
  const groups = list.groups ?? []
  const depthOf = (group: CueListGroupDef): number => {
    let depth = 0
    let parentId = group.parentId
    const seen = new Set<string>()
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId)
      const parent = groups.find((g) => g.id === parentId)
      if (!parent) break
      depth += 1
      parentId = parent.parentId
    }
    return depth
  }
  const anchorOf = (group: CueListGroupDef): { at: number; kind: 0 | 1 } => {
    const firstMember = list.steps.findIndex((step) => step.groupId === group.id)
    if (firstMember >= 0) return { at: firstMember, kind: 1 }
    // A parent group with no member steps of its own anchors to its
    // first child — its header sits above the child's.
    const children = groups.filter((g) => g.parentId === group.id)
    if (children.length) {
      const childAnchors = children.map((child) => anchorOf(child))
      const first = childAnchors.reduce((min, item) => item.at < min.at ? item : min, childAnchors[0])
      return { at: first.at, kind: 1 }
    }
    if (group.afterStepId === null) return { at: 0, kind: 0 }
    if (group.afterStepId) {
      const at = list.steps.findIndex((step) => step.id === group.afterStepId)
      return { at: at >= 0 ? at + 1 : list.steps.length, kind: 0 }
    }
    return { at: list.steps.length, kind: 0 }
  }
  const headersAt = new Map<number, { group: CueListGroupDef; kind: 0 | 1 }[]>()
  for (const group of groups) {
    const anchor = anchorOf(group)
    const at = headersAt.get(anchor.at) ?? []
    at.push({ group, kind: anchor.kind })
    headersAt.set(anchor.at, at)
  }
  // At one anchor, parents come before children (depth), and an empty
  // group inserted below a step comes before the group that owns the
  // next step (an afterStepId anchor is "above" a member anchor).
  for (const at of headersAt.values()) at.sort((a, b) => depthOf(a.group) - depthOf(b.group) || a.kind - b.kind)
  const items: CuelistDisplayItem[] = []
  const stepDepth = (step: CueStepDef): number => {
    const group = groups.find((g) => g.id === step.groupId)
    return group ? depthOf(group) + 1 : 0
  }
  for (let i = 0; i <= list.steps.length; i += 1) {
    for (const { group } of headersAt.get(i) ?? []) items.push({ kind: 'group', group, depth: depthOf(group) })
    if (i < list.steps.length) items.push({ kind: 'step', step: list.steps[i], depth: stepDepth(list.steps[i]) })
  }
  return items
}

export type CueStepDropTarget =
  | { kind: 'step'; id: string; after: boolean }
  | { kind: 'group'; id: string }
  | { kind: 'end' }

/** Drag-and-drop in the cuelist (Jake, 4 Dec 2026): move a step before or
 *  after another step (joining that step's group), onto a group header
 *  (first in that group), or to the end (out of every group). Playback
 *  order follows the new list order. Returns null when nothing changes. */
export function moveCueStepTo(list: CueListDef, stepId: string, target: CueStepDropTarget): CueListDef | null {
  const original = list.steps.findIndex((s) => s.id === stepId)
  if (original < 0) return null
  const step = list.steps[original]
  const others = list.steps.filter((s) => s.id !== stepId)
  let insert = others.length
  let groupId: string | undefined
  if (target.kind === 'step') {
    if (target.id === stepId) return null
    const at = others.findIndex((s) => s.id === target.id)
    if (at < 0) return null
    insert = at + (target.after ? 1 : 0)
    groupId = others[at].groupId
  } else if (target.kind === 'group') {
    const group = list.groups?.find((g) => g.id === target.id)
    if (!group) return null
    groupId = group.id
    const first = others.findIndex((s) => s.groupId === group.id)
    if (first >= 0) insert = first
    else if (group.afterStepId === null) insert = 0
    else if (group.afterStepId) {
      const at = others.findIndex((s) => s.id === group.afterStepId)
      insert = at >= 0 ? at + 1 : others.length
    }
  }
  const steps = [...others]
  const { groupId: _old, ...rest } = step
  steps.splice(insert, 0, groupId ? { ...rest, groupId } : rest)
  const unchanged = steps.every((s, i) => s.id === list.steps[i].id) && step.groupId === groupId
  if (unchanged) return null
  // An empty group anchored below the moved step stays where it was.
  const previousId = original > 0 ? list.steps[original - 1].id : null
  const groups = list.groups?.map((g) => g.afterStepId === stepId ? { ...g, afterStepId: previousId } : g)
  return { ...list, steps, ...(groups ? { groups } : {}) }
}

/** Whether a group is hidden because it or any ancestor is collapsed
 *  (`includeSelf` false = only ancestors). */
export function hiddenByCollapse(groups: CueListGroupDef[], groupId: string | undefined, collapsed: Record<string, boolean>, includeSelf: boolean): boolean {
  const seen = new Set<string>()
  let id = includeSelf ? groupId : groups.find((g) => g.id === groupId)?.parentId
  while (id && !seen.has(id)) {
    if (collapsed[id]) return true
    seen.add(id)
    id = groups.find((g) => g.id === id)?.parentId
  }
  return false
}

/** Nest a group inside another (or back to the top with null) — groups
 *  nest to any depth. The moved subtree's steps are gathered right after
 *  the new parent's last step so the folders stay contiguous. */
export function nestCueListGroup(list: CueListDef, groupId: string, parentId: string | null): CueListDef | null {
  const groups = list.groups ?? []
  const group = groups.find((g) => g.id === groupId)
  if (!group || (group.parentId ?? null) === parentId || !canParentGroup(groups, groupId, parentId)) return null
  const next = groups.map((g) => g.id === groupId ? { ...g, parentId: parentId ?? undefined } : g)
  if (!parentId) return { ...list, groups: next }
  const subtreeOf = (rootId: string) => {
    const ids = new Set<string>([rootId])
    for (let grew = true; grew;) { grew = false; for (const g of next) if (g.parentId && ids.has(g.parentId) && !ids.has(g.id)) { ids.add(g.id); grew = true } }
    return ids
  }
  const moving = subtreeOf(groupId)
  const movingSteps = list.steps.filter((s) => s.groupId && moving.has(s.groupId))
  const rest = list.steps.filter((s) => !(s.groupId && moving.has(s.groupId)))
  const parentTree = subtreeOf(parentId)
  let at = -1
  rest.forEach((s, i) => { if (s.groupId && parentTree.has(s.groupId)) at = i })
  const parent = groups.find((g) => g.id === parentId)
  if (at < 0) {
    const anchor = parent?.afterStepId
    at = anchor === null ? -1 : anchor ? rest.findIndex((s) => s.id === anchor) : rest.length - 1
  }
  const steps = [...rest]
  steps.splice(at + 1, 0, ...movingSteps)
  const afterId = at >= 0 ? rest[at].id : null
  return { ...list, steps, groups: next.map((g) => moving.has(g.id) && !steps.some((s) => s.groupId === g.id) ? { ...g, afterStepId: afterId } : g) }
}

export type CueListCommand =
  | { type: 'add'; step: CueStepDef; index?: number }
  | { type: 'remove'; id: string }
  | { type: 'move'; id: string; direction: -1 | 1 }
  /** Rename a step's cue (the step IS its cue — there is no shared cue
   *  to re-point at any more, so the old re-pointing form is gone). */
  | { type: 'rename-step'; id: string; name: string }
  | { type: 'paste'; steps: CueStepDef[]; index?: number; makeId: () => string }

export function editCueList(list: CueListDef, command: CueListCommand): CueListDef {
  if (command.type === 'add') { const steps = [...list.steps]; steps.splice(command.index ?? steps.length, 0, structuredClone(command.step)); return { ...list, steps } }
  if (command.type === 'remove') return { ...list, steps: list.steps.filter((step) => step.id !== command.id) }
  if (command.type === 'rename-step') return { ...list, steps: list.steps.map((step) => step.id === command.id ? { ...step, cue: { ...step.cue, name: command.name } } : step) }
  if (command.type === 'paste') { const steps = [...list.steps]; steps.splice(command.index ?? steps.length, 0, ...command.steps.map((step) => { const copy = structuredClone(step); copy.id = command.makeId(); copy.cue = { ...copy.cue, id: copy.id }; return copy })); return { ...list, steps } }
  const index = list.steps.findIndex((step) => step.id === command.id), target = index + command.direction
  if (index < 0 || target < 0 || target >= list.steps.length) return list
  const steps = [...list.steps]; [steps[index], steps[target]] = [steps[target], steps[index]]
  return { ...list, steps }
}

export function filterCueSteps(list: CueListDef, query: string): CueStepDef[] {
  const needle = query.trim().toLowerCase()
  return needle ? list.steps.filter((step) => step.cue.name.toLowerCase().includes(needle)) : list.steps
}

export function cueListStatus(list: CueListDef, index: number, elapsedMs: number) {
  const current = list.steps[index]
  const next = list.steps[index + 1] ?? (list.loop ? list.steps[0] : undefined)
  const total = current ? current.fadeMs + current.holdMs : 0
  return { current, next, remainingMs: Math.max(0, total - Math.max(0, elapsedMs)) }
}
