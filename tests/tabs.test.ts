import { expect, test } from 'claude-code/testing'

import { add, addPhase, loopOf, newStats } from '../hooks/telemetry/stats'
import { buildGroupsView } from '../hooks/telemetry/tree'
import { groupsLayout } from '../hooks/ui/groups'
import { labelRoom } from '../hooks/ui/calls'
import { fitName, textWidth } from '../hooks/ui/format'
import { tabLabels, tabsWidth } from '../hooks/ui/pane'

const ROOT = '/home/u/repos/app'
const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 40, placement: 'dock', scroll: { offset: 0, bodyRows: 5 }, view: {} },
} as const
const timers = globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }
const wait = (ms: number) => new Promise<void>(r => timers.setTimeout(r, ms))

test('las pestañas se acortan cuando no caben, contando el «N: » de cada atajo: nunca desbordan', async () => {
  const at = (columns: number) => {
    const t = tabLabels(columns)
    return `${t.hotkeys ? 'hotkeys ' : ''}${t.names.join(t.separator)}`
  }
  expect(at(56)).toBe('hotkeys Tree │ Calls │ Slowest │ Groups')
  expect(at(40)).toBe('hotkeys Tree│Calls│Slow│Grp')
  expect(at(30)).toBe('hotkeys TreeCallsSlowGrp')
  expect(at(20)).toBe('Tree│Calls│Slow│Grp')
  for (let columns = 16; columns <= 80; columns++) expect(tabsWidth(tabLabels(columns))).toBeLessThanOrEqual(columns)
})

test('Groups suma todos los agentes: la misma parte una vez, con llamadas, tiempo y la más lenta; suman el 100 %', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 60_000
  addPhase(main, 'thinking', 30_000, 1)
  add(main.tools, 'Read', 20_000, 4)
  main.tools.get('Read')!.maxMs = 9_000
  main.requests = 3
  main.reasoned = 2
  main.outputTokens = 1_000
  const a1 = loopOf(s, 'a1')
  a1.lifeMs = 40_000
  addPhase(a1, 'thinking', 10_000, 1)
  add(a1.tools, 'Read', 25_000, 6)
  a1.tools.get('Read')!.maxMs = 12_000
  add(a1.tools, 'bash:git:git status', 100, 1)
  a1.requests = 2
  a1.reasoned = 0
  a1.outputTokens = 500
  a1.contextTokens = 9_000
  const v = buildGroupsView(s, 0)
  // Sin regla de More: también Git, con su 0,1 %.
  expect(v.groups.map(g => [g.label, g.ms, g.calls, g.reasoned])).toEqual([
    ['📖 Read/search', 45_000, 10, undefined],
    ['🧠 Thinking', 40_000, 5, 2],
    ['🔩 Overhead', 14_900, undefined, undefined],
    ['🌿 Git', 100, 1, undefined],
  ])
  expect(Math.round(v.groups.reduce((a, g) => a + g.share, 0) * 1000)).toBe(1000)
  // La misma parte de dos agentes: una sola, sumada, con la más lenta de las dos (avg = 45 s / 10).
  expect(v.groups[0]?.parts).toEqual([{ name: 'Read', ms: 45_000, calls: 10, maxMs: 12_000 }])
  expect(v.groups[1]?.parts.map(p => p.name)).toEqual(['Reasoning'])
  expect(v.groups[1]?.avgMs).toBe(8_000)
  // Los tokens: solo la salida sumada; el contexto es de cada agente.
  expect(v.output).toBe(1_500)
})

test('Groups en una línea: a 56 caben todas las columnas; a 40 se quita max; más estrecho, avg y luego el %', async () => {
  expect(groupsLayout(56)).toEqual({ max: true, avg: true, pct: true, bar: true })
  expect(groupsLayout(40)).toEqual({ max: false, avg: true, pct: true, bar: false })
  // Las partes reservan el mismo hueco que el % de la cabecera (para alinear): a 36 cabe, a 35 ya no.
  expect(groupsLayout(36)).toEqual({ max: false, avg: false, pct: true, bar: false })
  expect(groupsLayout(35)).toEqual({ max: false, avg: false, pct: false, bar: false })
  expect(groupsLayout(24)).toEqual({ max: false, avg: false, pct: false, bar: false })
})

test('a 40 columnas nada pasa a dos líneas: pestañas cortas y Calls con la etiqueta recortada y las filas que caben', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => {
    await wait(5)
    return { result: {} }
  })
  await $.turn.start({ text: 'hola', turnId: 't1' })
  for (let i = 0; i < 6; i++) await $.tool.run({ tool: 'Bash', command: `grep -rn "una búsqueda bastante larga ${i}" src/`, tool_use_id: `u${i}` })
  const ui = await $.ui.mount(PANE)
  const all = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect((await all()).slice(0, 7)).toEqual(['Tree', '│', 'Calls', '│', 'Slow', '│', 'Grp'])
  await ui.press({ key: 'tab:calls' })
  const seen = await all()
  // Slowest: primero lo que tardó (pegado a la izquierda) y luego la hora, para buscar la llamada.
  await ui.press({ key: 'tab:slowest' })
  const slow = await all()
  await ui.unmount()
  // Tras las pestañas (solo main: sin selector de agente).
  const body = slow.slice(7).filter(x => x.trim() !== '')
  expect(body[0]).toMatch(/^\d+(\.\d)?s$|^\d+:\d\d$/)
  expect(body[1]).toMatch(/^\d\d:\d\d$/)
  expect(slow.slice(7).filter(x => x.startsWith('grep'))).toHaveLength(2)
  // bodyRows 5: margen y pestañas, 2 llamadas y «… 4 more» (solo main: sin selector de agente).
  const labels = seen.filter(x => x.startsWith('grep'))
  expect(labels).toHaveLength(2)
  expect(seen.at(-1)).toBe('… 4 more')
  expect(labels[0]).toBe(fitName('grep -rn "una búsqueda bastante larga 5" src/', labelRoom(40), 2))
  expect(labels.every(x => textWidth(x) <= labelRoom(40))).toBe(true)
  expect(labelRoom(40)).toBeGreaterThan(2)
})
