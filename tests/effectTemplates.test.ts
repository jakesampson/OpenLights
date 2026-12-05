// LightKey's built-in effect templates (Guide ch.10, p.148): the real
// template names, kinds and beat flags from Jake's LightKey screenshots
// (21 Nov 2026, 9.15.56 / 9.16.05 / 9.16.22 pm), and the effects the
// chooser builds from them.
import { describe, expect, it } from 'vitest'
import {
  ALL_LIGHTKEY_TEMPLATES,
  EFFECT_TEMPLATE_SECTIONS,
  createEffectFromTemplate,
  defaultEffectDurationMs,
  findLightKeyTemplate
} from '../src/renderer/src/lib/effectTemplates'
import { patternPixelValue } from '../src/renderer/src/lib/patternRuntime'

describe('LightKey effect templates', () => {
  it('lists built-in effect templates grouped by property', () => {
    expect(EFFECT_TEMPLATE_SECTIONS.map((s) => [s.label, s.templates.length])).toEqual([
      ['Dimmer', 18],
      ['Color', 27],
      ['Position', 18],
      ['Zoom', 4],
      ['Iris', 5]
    ])
    expect(ALL_LIGHTKEY_TEMPLATES).toHaveLength(72)
    expect(new Set(ALL_LIGHTKEY_TEMPLATES.map((t) => t.name)).size).toBe(72)
    expect(new Set(ALL_LIGHTKEY_TEMPLATES.map((t) => t.id)).size).toBe(72)
  })

  it('marks only the beat-controlled templates with the pulse icon', () => {
    const beat = ALL_LIGHTKEY_TEMPLATES.filter((t) => t.beat).map((t) => t.name)
    expect(beat).toEqual(['Beat Meteor', 'Beat Strike', 'Beat Flash', 'Beat Flash ×4', 'Beat Comet'])
  })

  it('gives Dimmer pattern tiles to the first nine and curve tiles to the last nine', () => {
    const dimmer = EFFECT_TEMPLATE_SECTIONS[0].templates
    expect(dimmer.slice(0, 9).every((t) => t.kind === 'pattern')).toBe(true)
    expect(dimmer.slice(9).every((t) => t.kind === 'curve')).toBe(true)
    expect(dimmer[0].name).toBe('Barn Doors')
    expect(dimmer[8].name).toBe('Shades')
    expect(dimmer[9].name).toBe('Beat Flash')
    expect(dimmer[17].name).toBe('Venetian Blinds')
  })

  it('gives Color pattern tiles to the first twenty-two and curve tiles to the last five', () => {
    const color = EFFECT_TEMPLATE_SECTIONS[1].templates
    expect(color.slice(0, 22).every((t) => t.kind === 'pattern')).toBe(true)
    expect(color.slice(22).every((t) => t.kind === 'curve')).toBe(true)
    expect(color[0].name).toBe('Beat Comet')
    expect(color[11].name).toBe('K.I.T.T.')
    expect(color[21].name).toBe('Twinkle Star')
    expect(color[22].name).toBe('Birthday Party')
    expect(color[26].name).toBe('Treasure Flower')
  })

  it('builds Twinkle Star with a synchronized, adjustable yellow-to-white color fade', () => {
    const twinkle = createEffectFromTemplate(findLightKeyTemplate('builtin-color-twinkle-star')!, ['fx1'])
    expect(twinkle).toMatchObject({
      kind: 'pattern',
      pattern: 'twinkle',
      attribute: 'color',
      durationMs: 2000,
      twinkleSpeed: 1,
      twinkleFadeInMs: 1200,
      samples: [
        { id: 'sample-bg', color: '#000000' },
        { id: 'sample-1', color: '#ffdf00' },
        { id: 'sample-2', color: '#ffffff' }
      ]
    })

    const samples = twinkle.samples!
    const colorAt = (time: number, pixel: number, speed = 1) =>
      patternPixelValue('twinkle', { ...twinkle, twinkleSpeed: speed }, samples, time, 2, pixel, 4, true, 1.2).color!
    const yellow = colorAt(0, 0)
    const middle = colorAt(0.5, 0)
    const white = colorAt(1, 0)
    const returnFade = colorAt(1.5, 0)
    const nextCycle = colorAt(2, 0)
    expect(yellow).toEqual({ r: 255, g: 223, b: 0 })
    expect(middle).toEqual({ r: 255, g: 239, b: 127.5 })
    expect(white).toEqual({ r: 255, g: 255, b: 255 })
    expect(returnFade).toEqual(middle)
    expect(nextCycle).toEqual(yellow)
    expect([0, 1, 2, 3].map((pixel) => colorAt(0.5, pixel))).toEqual(Array(4).fill(middle))
    expect(colorAt(0.5, 0, 2)).toEqual(white)
  })

  it('eases Twinkle Star in from black over its configured fade duration', () => {
    const twinkle = createEffectFromTemplate(findLightKeyTemplate('builtin-color-twinkle-star')!, ['fx1'])
    const samples = twinkle.samples!
    const colorAtActivationTime = (elapsed: number) =>
      patternPixelValue('twinkle', twinkle, samples, 0, 2, 0, 1, true, elapsed).color!

    expect(colorAtActivationTime(0)).toEqual({ r: 0, g: 0, b: 0 })
    expect(colorAtActivationTime(0.6)).toEqual({ r: 127.5, g: 111.5, b: 0 })
    expect(colorAtActivationTime(1.2)).toEqual({ r: 255, g: 223, b: 0 })
  })

  it('gives Position movement tiles to the first fourteen and curve tiles to the last four', () => {
    const position = EFFECT_TEMPLATE_SECTIONS[2].templates
    expect(position.slice(0, 14).every((t) => t.kind === 'movement')).toBe(true)
    expect(position.slice(14).every((t) => t.kind === 'curve')).toBe(true)
    expect(position[0].name).toBe('Bow Tie')
    expect(position[13].name).toBe('Zigzag 5')
    expect(position[14].name).toBe('Ballyhoo (Mirrored)')
    expect(position[17].name).toBe('Wiper')
  })

  it('builds a pattern effect with the template’s samples', () => {
    const rain = createEffectFromTemplate(findLightKeyTemplate('builtin-dimmer-rain')!, ['fx1'])
    expect(rain.kind).toBe('pattern')
    expect(rain.pattern).toBe('rain')
    expect(rain.attribute).toBe('intensity')
    expect(rain.name).toBe('Rain')
    expect(rain.samples).toEqual([
      { id: 'sample-bg', value: 0 },
      { id: 'sample-1', value: 100 }
    ])
    const kitt = createEffectFromTemplate(findLightKeyTemplate('builtin-color-k-i-t-t')!, ['fx1'])
    expect(kitt.pattern).toBe('scanner')
    expect(kitt.attribute).toBe('color')
    expect(kitt.samples?.[1]?.color).toBe('#ff0000')
  })

  it('builds a beat effect with the template’s multiplier', () => {
    const flash = createEffectFromTemplate(findLightKeyTemplate('builtin-dimmer-beat-flash-4')!, ['fx1'])
    expect(flash.kind).toBe('curve')
    expect(flash.timingMode).toBe('beat')
    expect(flash.beatMultiplier).toBe(4)
  })

  it('builds a movement effect on the template’s path', () => {
    const bowTie = createEffectFromTemplate(findLightKeyTemplate('builtin-position-bow-tie')!, ['fx1'])
    expect(bowTie.kind).toBe('movement')
    expect(bowTie.attribute).toBe('position')
    expect(bowTie.movementPathId).toBe('builtin-bow-tie')
  })

  it('defaults new position effects to 10s and other new effects to 2s', () => {
    // Jake, 26 Nov 2026: the default duration on all position effects
    // should be 10 seconds. The guide (p.150) pins no LightKey default
    // — the duration is a field the user can change. Both the movement
    // templates and the curve position templates take 10s; a saved
    // effect keeps its own duration (only new effects take the default).
    const position = EFFECT_TEMPLATE_SECTIONS[2].templates
    expect(position.every((t) => createEffectFromTemplate(t, ['fx1']).durationMs === 10000)).toBe(true)
    const dimmer = EFFECT_TEMPLATE_SECTIONS[0].templates
    expect(dimmer.every((t) => createEffectFromTemplate(t, ['fx1']).durationMs === 2000)).toBe(true)
    expect(defaultEffectDurationMs('position')).toBe(10000)
    expect(defaultEffectDurationMs('color')).toBe(2000)
    expect(defaultEffectDurationMs('intensity')).toBe(2000)
  })

  it('gives Iris five curve tiles from Jake’s screenshot', () => {
    // 21 Nov 2026, 10.20.06 pm: Fireworks, Iris Alternating, Iris
    // Closing, Iris Opening, Iris Wave — the same line-icon shapes as
    // Zoom, so the same curve mappings.
    const iris = EFFECT_TEMPLATE_SECTIONS[4].templates
    expect(iris.map((t) => t.name)).toEqual([
      'Fireworks',
      'Iris Alternating',
      'Iris Closing',
      'Iris Opening',
      'Iris Wave'
    ])
    expect(iris.every((t) => t.kind === 'curve')).toBe(true)
    // Fireworks is a burst-then-fade curve (see the comment in
    // effectTemplates.ts) — flag for Jake to confirm it isn't a pattern.
    expect(iris[0].curveComponents?.[0].points.map((p) => [p.x, p.y])).toEqual([[0, 1], [0.5, 0], [1, 0]])
    expect(iris[2].curveComponents?.[0].points.map((p) => [p.x, p.y])).toEqual([[0, 1], [1, 0]])
    expect(iris[3].curveComponents?.[0].points.map((p) => [p.x, p.y])).toEqual([[0, 0], [1, 1]])
  })

  it('builds an iris curve effect with one iris curve', () => {
    const wave = createEffectFromTemplate(findLightKeyTemplate('builtin-iris-wave')!, ['fx1'])
    expect(wave.kind).toBe('curve')
    expect(wave.attribute).toBe('iris')
    expect(wave.name).toBe('Iris Wave')
    expect(wave.curveComponents?.map((c) => c.component)).toEqual(['iris'])
  })

  it('builds a colour curve effect with one curve per component', () => {
    const rainbow = createEffectFromTemplate(findLightKeyTemplate('builtin-color-rainbow')!, ['fx1'])
    expect(rainbow.kind).toBe('curve')
    expect(rainbow.curveComponents?.map((c) => c.component)).toEqual(['hue', 'saturation', 'brightness'])
  })

  it('builds the Ballyhoo variants with their fixture orders', () => {
    const mirrored = createEffectFromTemplate(findLightKeyTemplate('builtin-position-ballyhoo-mirrored')!, ['fx1'])
    expect(mirrored.mirrorPan).toBe(true)
    const random = createEffectFromTemplate(findLightKeyTemplate('builtin-position-ballyhoo-random')!, ['fx1'])
    expect(random.fixtureOrder).toBe('random-fixed')
  })
})
