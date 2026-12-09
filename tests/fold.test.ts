import { expect, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import { addPhase, loopOf, newStats } from '../hooks/telemetry/stats'
import { buildTree, flatten } from '../hooks/telemetry/tree'
import { openCount } from '../hooks/ui/panel-state'

const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 70, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

type El = { type?: string; props?: Record<string, unknown>; children?: unknown }

/** El texto de un elemento dibujado, juntando el de todos sus hijos. */
function textOf(x: unknown): string {
  if (typeof x === 'string') return x
  if (Array.isArray(x)) return x.map(textOf).join('')
  if (!x || typeof x !== 'object') return ''
  const el = x as El
  return textOf(el.children ?? el.props?.children)
}

/** Las filas del panel, de arriba abajo: el texto de cada hijo del cuerpo. */
async function rows(ui: { drawn: () => Promise<unknown> }): Promise<string[]> {
  const body = (await ui.drawn()) as El
  return (Array.isArray(body.children) ? body.children : []).map(textOf)
}

/** main y un subagente a1, cada uno con su categoría de lecturas. */
async function rig($: Engine, on: On) {
  on('session.cwd', () => ({ value: '/home/u/repos/app' }))
  on('agent.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => ({ result: {} }))
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.tool.run({ tool: 'Bash', command: 'ls main.ts', tool_use_id: 'm1' })
  await $.tool.run({ tool: 'Bash', command: 'ls sub.ts', tool_use_id: 'b1', agentId: 'a1' })
}

test('solo la primera categoría de cada agente va marcada como primera', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 10_000
  addPhase(main, 'thinking', 6_000, 1)
  addPhase(main, 'writing', 3_000, 1)
  const a1 = loopOf(s, 'a1', 0)
  Object.assign(a1, { description: 'a1', status: 'done', lifeMs: 4_000 })
  addPhase(a1, 'thinking', 2_000, 1)
  addPhase(a1, 'writing', 1_000, 1)
  const firsts = flatten(buildTree(s, 10_000)).filter(l => l.kind === 'cat' && l.first)
  expect(firsts.map(l => [l.owner, l.label])).toEqual([
    ['main', '🧠 Thinking'],
    ['a1', '🧠 Thinking'],
  ])
  expect(openCount(new Set(['main|read', 'main|thinking', 'a1|read']), 'main')).toBe(2)
  expect(openCount(new Set(['main|read']), 'a1')).toBe(0)
})

test('el `−` solo sale con categorías abiertas, en la primera fila de ese agente, y sin mover nada de sitio', async ($, on) => {
  await rig($, on)
  const ui = await $.ui.mount(PANE)
  const closed = await rows(ui)
  expect(closed.some(r => r.includes('−'))).toBe(false)

  await ui.press({ key: 'cat:a1:read' })
  const open = await rows(ui)
  const marked = open.filter(r => r.includes('−'))
  expect(marked).toHaveLength(1)
  // En la fila justo debajo de la del agente a1, entre la línea del árbol y el icono.
  const at = open.indexOf(marked[0] ?? '')
  expect(open[at - 1]).toContain('🤖')
  expect(open[at - 1]).not.toContain('main')
  // Debajo del punto de estado de su agente, con un espacio antes del icono.
  expect(marked[0]?.indexOf('− ')).toBe(open[at - 1]?.indexOf('●'))
  // La misma fila sin el `−` es la de antes, carácter a carácter hasta el nombre: nada se mueve. (Las
  // columnas de la derecha cambian con el reloj real entre los dos dibujos.)
  const lead = (r: string | undefined) => (r ?? '').replace(/\d.*$/, '')
  expect(closed.map(lead)).toContain(lead(marked[0]).replace('−', ' '))
  // main, sin nada abierto, sigue sin `−`; su primera fila es la de antes.
  const mainFirst = open[open.findIndex(r => r.includes('🤖') && r.includes('main')) + 1]
  expect(closed.map(lead)).toContain(lead(mainFirst))
  await ui.unmount()
})

test('el `−` pliega solo las categorías de su agente: las de los demás siguen abiertas', async ($, on) => {
  await rig($, on)
  const ui = await $.ui.mount(PANE)
  // Las partes desplegadas (`ls`, con sus llamadas): las de main cuelgan de su rama `│`; las de a1, no.
  const parts = async () => (await rows(ui)).filter(r => /^[│ ]+ls\d/.test(r)).map(r => (r.startsWith('│') ? 'main' : 'a1'))
  await ui.press({ key: 'cat:main:read' })
  await ui.press({ key: 'cat:a1:read' })
  expect((await rows(ui)).filter(r => r.includes('−'))).toHaveLength(2)
  expect(await parts()).toEqual(['main', 'a1'])

  await ui.press({ key: 'fold:main' })
  expect(await parts()).toEqual(['a1'])
  // El de main desaparece (ya no tiene nada abierto); el de a1 sigue.
  expect((await rows(ui)).filter(r => r.includes('−'))).toHaveLength(1)
  await ui.press({ key: 'fold:a1' })
  expect(await parts()).toEqual([])
  expect((await rows(ui)).some(r => r.includes('−'))).toBe(false)
  await ui.unmount()
})

test('frontera de ids: con a1 y a10 abiertos, plegar a1 deja abiertos los de a10', async ($, on) => {
  expect(openCount(new Set(['a1|read', 'a10|read', 'a10|thinking']), 'a1')).toBe(1)
  await rig($, on)
  await $.tool.run({ tool: 'Bash', command: 'ls ten.ts', tool_use_id: 't1', agentId: 'a10' })
  const ui = await $.ui.mount(PANE)
  const keys = async () => (await ui.findAll({ type: 'Button' })).map(b => String(b.key)).filter(k => k.startsWith('fold:'))
  await ui.press({ key: 'cat:a1:read' })
  await ui.press({ key: 'cat:a10:read' })
  expect((await keys()).sort()).toEqual(['fold:a1', 'fold:a10'])
  await ui.press({ key: 'fold:a1' })
  expect(await keys()).toEqual(['fold:a10'])
  await ui.unmount()
})
