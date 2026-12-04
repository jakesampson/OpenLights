import type { VenueObject, VenueSurface } from '@shared/types'
import { defaultVenue3D, newVenueSeating, newVenueSurface, shapePoints, venueObjectValid, type VenueShape } from '../lib/venue3d'
import { STAGE_GROUND_Y } from '../lib/venue3dScene'
import { useShowStore } from '../stores/showStore'
import { usePreview3DStore } from '../stores/preview3dStore'

export function Venue3DEditPanel() {
  const show = useShowStore((state) => state.show)
  const locked = useShowStore((state) => state.locked)
  const selectedId = usePreview3DStore((state) => state.selectedVenueId)
  const selectedPoint = usePreview3DStore((state) => state.selectedVenuePoint)
  const selectedEdge = usePreview3DStore((state) => state.selectedVenueEdge)
  const select = usePreview3DStore((state) => state.selectVenueObject)
  const error = usePreview3DStore((state) => state.venueError)
  const setError = usePreview3DStore((state) => state.setVenueError)
  const venue = show?.venue3d ?? defaultVenue3D()
  const selected = venue.objects.filter(venueObjectValid).find((object) => object.id === selectedId)
  if (locked) return <section aria-label="Venue editor" className="text-xs text-dim">Unlock the project to edit the venue.</section>

  const commit = (objects: VenueObject[]) => {
    if (!show || useShowStore.getState().locked) return
    useShowStore.getState().updateProject({ venue3d: { objects } })
    setError(null)
  }
  const change = (object: VenueObject) => {
    if (!venueObjectValid(object)) {
      setError('Invalid geometry or seating values. Shapes must not cross themselves or collapse.')
      return
    }
    commit(venue.objects.map((item) => item.id === object.id ? object : item))
  }
  const add = (kind: VenueObject['kind']) => {
    const id = crypto.randomUUID()
    const item = kind === 'seating' ? newVenueSeating(id) : newVenueSurface(kind, id)
    commit([...venue.objects, item])
    select(id)
  }
  const numberField = (label: string, value: number, apply: (next: number) => void, options?: { min?: number; max?: number; step?: number }) => (
    <label key={label} className="block text-[10px] text-dim">{label}
      <input type="number" aria-label={label} value={value} min={options?.min} max={options?.max} step={options?.step ?? 0.1}
        onChange={(event) => {
          if (event.target.value === '') return
          const next = event.target.valueAsNumber
          if (Number.isFinite(next)) apply(next)
        }}
        className="mt-1 w-full rounded border border-line bg-panel2 px-2 py-1 text-xs text-text" />
    </label>
  )

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto text-xs" aria-label="Venue editor">
      <strong>Venue editor</strong>
      {venue.objects.some((object) => !venueObjectValid(object)) && <p role="alert" className="text-red-300">Some saved venue objects are invalid and cannot be displayed. Reset the venue or correct the saved project.</p>}
      <p className="text-dim">Select an object, a shape point (blue) or an edge (orange) in the 3D view, then drag the arrows. Dragging an edge slides it in one direction. Dimensions use 3D world units.</p>
      <div className="grid grid-cols-2 gap-1">
        <button type="button" className="rounded bg-panel2 px-2 py-1" onClick={() => add('stage')}>Add stage</button>
        <button type="button" className="rounded bg-panel2 px-2 py-1" onClick={() => add('floor')}>Add floor</button>
        <button type="button" className="rounded bg-panel2 px-2 py-1" onClick={() => add('wall')}>Add wall</button>
        <button type="button" className="rounded bg-panel2 px-2 py-1" onClick={() => add('seating')}>Add seating</button>
      </div>
      <label className="text-dim">Venue object
        <select aria-label="Venue object" value={selectedId ?? ''} onChange={(event) => select(event.target.value || null)} className="mt-1 w-full rounded border border-line bg-panel2 px-2 py-1 text-text">
          <option value="">Select an object</option>
          {venue.objects.filter(venueObjectValid).map((object) => <option key={object.id} value={object.id}>{object.name || object.kind}</option>)}
        </select>
      </label>
      {selected && <>
        <label className="text-dim">Name<input aria-label="Venue object name" value={selected.name} onChange={(event) => change({ ...selected, name: event.target.value })} className="mt-1 w-full rounded border border-line bg-panel2 px-2 py-1 text-text" /></label>
        <label className="text-dim">Color<input type="color" aria-label="Venue object color" value={selected.color} onChange={(event) => change({ ...selected, color: event.target.value })} className="ml-2" /></label>
        <div className="grid grid-cols-2 gap-2">
          {(['x', 'y', 'z'] as const).map((axis) => numberField(`Position ${axis.toUpperCase()}`, selected.position[axis], (value) => change({ ...selected, position: { ...selected.position, [axis]: value } })))}
          {numberField('Rotation (degrees)', selected.rotation, (rotation) => change({ ...selected, rotation }), { step: 1 })}
          {selected.kind === 'stage' && numberField('Stage height', Math.round((selected.position.y - STAGE_GROUND_Y) * 100) / 100, (height) => change({ ...selected, position: { ...selected.position, y: Math.round((height + STAGE_GROUND_Y) * 100) / 100 } }), { min: 0.05 })}
        </div>
        {selected.kind === 'seating' ? <div className="grid grid-cols-2 gap-2">
          {numberField('Rows', selected.rows, (rows) => change({ ...selected, rows }), { min: 1, max: 100, step: 1 })}
          {numberField('Seats per row', selected.seatsPerRow, (seatsPerRow) => change({ ...selected, seatsPerRow }), { min: 1, max: 100, step: 1 })}
          {numberField('Row spacing', selected.rowSpacing, (rowSpacing) => change({ ...selected, rowSpacing }), { min: 0.1 })}
          {numberField('Seat spacing', selected.seatSpacing, (seatSpacing) => change({ ...selected, seatSpacing }), { min: 0.1 })}
          {numberField('Centre aisle width', selected.aisleWidth, (aisleWidth) => change({ ...selected, aisleWidth }), { min: 0 })}
        </div> : <VenuePointsEditor surface={selected} selectedPoint={selectedPoint} selectedEdge={selectedEdge} select={select} change={change} numberField={numberField} />}
        <div className="flex gap-2">
          <button type="button" className="rounded bg-panel2 px-2 py-1" onClick={() => {
            const copy = structuredClone(selected)
            copy.id = crypto.randomUUID()
            copy.name = `${copy.name} copy`
            copy.position.x += 2
            commit([...venue.objects, copy])
            select(copy.id)
          }}>Duplicate</button>
          <button type="button" className="rounded bg-panel2 px-2 py-1 text-red-300" onClick={() => { commit(venue.objects.filter((object) => object.id !== selected.id)); select(null) }}>Remove</button>
        </div>
      </>}
      {error && <p role="alert" className="text-red-300">{error}</p>}
      <button type="button" className="self-start rounded bg-panel2 px-2 py-1 text-dim" onClick={() => {
        if (!confirm('Restore the default 3D venue? This replaces your venue layout.')) return
        commit(defaultVenue3D().objects)
        select(null)
      }}>Reset venue</button>
    </section>
  )
}

function VenuePointsEditor({ surface, selectedPoint, selectedEdge, select, change, numberField }: {
  surface: VenueSurface
  selectedPoint: number | null
  selectedEdge: number | null
  select: (id: string, point?: number | null, edge?: number | null) => void
  change: (object: VenueObject) => void
  numberField: (label: string, value: number, apply: (next: number) => void) => React.ReactNode
}) {
  const index = selectedPoint !== null && selectedPoint >= 0 && selectedPoint < surface.points.length ? selectedPoint : null
  const point = index !== null ? surface.points[index] : null
  const edge = selectedEdge !== null && selectedEdge < surface.points.length ? selectedEdge : null
  return <div className="rounded border border-line p-2">
    {surface.kind !== 'wall' && <div className="mb-2 flex gap-1" role="group" aria-label="Outline shape">
      {([['rectangle', 'Rectangle'], ['circle', 'Circle'], ['semicircle', 'Semicircle']] as [VenueShape, string][]).map(([shape, label]) =>
        <button key={shape} type="button" className="flex-1 rounded bg-panel2 px-2 py-1" onClick={() => { change({ ...surface, points: shapePoints(shape, surface.points) }); select(surface.id) }}>{label}</button>)}
    </div>}
    {edge !== null && <p className="mb-2 text-dim">Edge {edge + 1} selected: drag the arrow to slide it.</p>}
    <label className="block text-dim">Shape point
      <select aria-label="Shape point" value={index ?? ''} onChange={(event) => select(surface.id, event.target.value === '' ? null : Number(event.target.value))} className="mt-1 w-full rounded bg-panel2 px-2 py-1 text-text">
        <option value="">Select a point</option>
        {surface.points.map((_, i) => <option key={i} value={i}>Point {i + 1}</option>)}
      </select>
    </label>
    {point && index !== null && <>
    <div className="mt-2 grid grid-cols-2 gap-2">
      {(['x', 'y'] as const).map((axis) => numberField(`Point ${axis === 'x' ? 'X' : surface.kind === 'wall' ? 'height' : 'depth'}`, point[axis], (value) => change({ ...surface, points: surface.points.map((p, i) => i === index ? { ...p, [axis]: value } : p) })))}
    </div>
    <div className="mt-2 flex gap-2">
      <button type="button" className="rounded bg-panel2 px-2 py-1" onClick={() => {
        const next = surface.points[(index + 1) % surface.points.length]
        const midpoint = { x: (point.x + next.x) / 2, y: (point.y + next.y) / 2 }
        change({ ...surface, points: [...surface.points.slice(0, index + 1), midpoint, ...surface.points.slice(index + 1)] })
        select(surface.id, index + 1)
      }}>Add point after</button>
      <button type="button" disabled={surface.points.length <= 3} className="rounded bg-panel2 px-2 py-1 disabled:opacity-40" onClick={() => {
        change({ ...surface, points: surface.points.filter((_, i) => i !== index) })
        select(surface.id, Math.max(0, index - 1))
      }}>Remove point</button>
    </div>
    </>}
  </div>
}
