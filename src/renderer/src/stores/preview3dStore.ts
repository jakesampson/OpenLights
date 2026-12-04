import { create } from 'zustand'

/** State shared between the Preview (3D view) and the edit-mode panel. */
interface Preview3DState {
  view3d: boolean
  /** House lights level, 0..1. */
  houseLevel: number
  venueEditing: boolean
  selectedVenueId: string | null
  selectedVenuePoint: number | null
  selectedVenueEdge: number | null
  venueError: string | null
  setView3d: (view3d: boolean) => void
  setHouseLevel: (houseLevel: number) => void
  setVenueEditing: (editing: boolean) => void
  selectVenueObject: (id: string | null, point?: number | null, edge?: number | null) => void
  setVenueError: (message: string | null) => void
}

export const usePreview3DStore = create<Preview3DState>((set) => ({
  view3d: false,
  houseLevel: 1,
  venueEditing: false,
  selectedVenueId: null,
  selectedVenuePoint: null,
  selectedVenueEdge: null,
  venueError: null,
  setView3d: (view3d) => set({ view3d }),
  setHouseLevel: (houseLevel) => set({ houseLevel: Math.max(0, Math.min(1, houseLevel)) }),
  setVenueEditing: (venueEditing) => set({ venueEditing, selectedVenueId: null, selectedVenuePoint: null, selectedVenueEdge: null, venueError: null }),
  selectVenueObject: (selectedVenueId, selectedVenuePoint = null, selectedVenueEdge = null) => set({ selectedVenueId, selectedVenuePoint, selectedVenueEdge }),
  setVenueError: (venueError) => set({ venueError })
}))
