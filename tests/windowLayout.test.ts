import { describe, expect, it } from 'vitest'
import { migrateShow } from '../src/shared/migrations'
describe('project window layout', () => {
  it('restores default panels for old projects and round trips hidden panels', () => {
    // Timeline v1 (Jake, 2 Dec 2026): the strip is a fifth panel in
    // the layout defaults — visible unless hidden from the Panels menu.
    expect(migrateShow({}).layout).toEqual({ preview: true, palette: true, inspector: true, shortcuts: true, timeline: true })
    const show = migrateShow({ layout: { preview: false, palette: true, inspector: false } })
    expect(migrateShow(JSON.parse(JSON.stringify(show))).layout).toEqual(show.layout)
  })
})
