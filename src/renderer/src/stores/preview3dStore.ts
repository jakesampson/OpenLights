import { create } from 'zustand'

/** State shared between the Preview (3D view) and the edit-mode panel. */
interface Preview3DState {
  view3d: boolean
  /** House lights level, 0..1. */
  houseLevel: number
  setView3d: (view3d: boolean) => void
  setHouseLevel: (houseLevel: number) => void
}

export const usePreview3DStore = create<Preview3DState>((set) => ({
  view3d: false,
  houseLevel: 1,
  setView3d: (view3d) => set({ view3d }),
  setHouseLevel: (houseLevel) => set({ houseLevel: Math.max(0, Math.min(1, houseLevel)) })
}))
