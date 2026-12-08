import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { loopOf, newStats, addPhase } from '../hooks/telemetry/stats'
import { buildTree, flatten } from '../hooks/telemetry/tree'
import { BAR_W, CALLS_W, ICON_W, PCT_W, TIME_W, callsText, reasonedText, textWidth } from '../hooks/ui/format'
import { rowLayout } from '../hooks/ui/rows'

const ROOT = '/home/u/repos/app'
const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const
const timers = globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }
const wait = (ms: number) => new Promise<void>(r => timers.setTimeout(r, ms))

async function texts($: Engine, bodyColumns = 56): Promise<string[]> {
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } })
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  return all
}

/** Cada paso: `thinking` si se dice, texto, y `stop`; o se corta antes de responder. */
function steps(on: On, plan: ('reasoned' | 'plain' | 'cut')[]) {
  let i = 0
  on('turn.step', async function* (_, e) {
    const kind = plan[i++]
    await wait(5)
    if (kind === 'reasoned') yield { kind: 'thinking', index: 0, text: '' } as never
    yield { kind: 'text', index: 1, text: 'hola' } as never
    if (kind === 'cut') throw new Error('cortado')
    yield { kind: 'stop', stopReason: 'end_turn', usage: null } as never
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn' } as never
  })
}

async function step($: Engine): Promise<void> {
  try {
    for await (const _ of $.turn.step({ turnId: 't', index: 1, model: 'claude-sonnet-5-5', messageCount: 2 })) {
      // nada
    }
  } catch {
    // Una petición cortada.
  }
}

test('Thinking cuenta peticiones y las que razonaron (2·1✦); una cortada sin respuesta no cuenta', async ($, on) => {
  steps(on, ['reasoned', 'plain', 'cut'])
  on('ui.open', () => ({ value: { isPlaced: true } }))
  for (let i = 0; i < 3; i++) await step($)
  const all = await texts($)
  const at = all.indexOf('Thinking')
  expect(at).toBeGreaterThan(-1)
  expect(all.slice(at + 1, at + 3)).toEqual(['2', '·1✦'])
  // La leyenda explica el ✦; la fila de main titula la columna.
  expect(all.some(x => x.trim() === '✦ reasoned')).toBe(true)
  expect(all[all.lastIndexOf('main') + 1]).toBe('Calls')

  // Desplegado: primero, en palabras, peticiones, razonadas y media; luego sus fases.
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'cat:main:thinking' })
  const open = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  const sum = open.findIndex(x => /^2 requests · 1 reasoned · avg \d+(\.\d)?s$/.test(x))
  expect(sum).toBeGreaterThan(-1)
  expect(open.slice(sum + 1).some(x => x === '  Text')).toBe(true)
  expect(open.some(x => x.startsWith('Avg '))).toBe(false)
  expect(open).not.toContain('All calls →')
})

test('la columna de llamadas cabe 999·999✦ y es igual en todas las líneas; la media sale del tiempo de Thinking', async () => {
  expect(textWidth(`${callsText(999)}${reasonedText(999)}`)).toBeLessThan(CALLS_W)
  expect(textWidth('Calls')).toBeLessThan(CALLS_W)
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 99_900, 1)
  main.requests = 999
  main.reasoned = 999
  const think = flatten(buildTree(s, 100_000)).find(l => l.category === 'thinking')
  expect([think?.calls, think?.reasoned]).toEqual([999, 999])
  expect(think?.avgMs).toBe(100)
})

test('a 40 columnas nada pasa a dos líneas: sin sitio para el nombre se quita la barra y luego las llamadas', async () => {
  // Las categorías de un agente de profundidad d van tras una rama de 4·(d+1) columnas.
  const free = (depth: number) => 40 - 4 * (depth + 1) - ICON_W - TIME_W - PCT_W
  expect(rowLayout(free(0))).toEqual({ bar: false, calls: true })
  expect(rowLayout(free(2))).toEqual({ bar: false, calls: true })
  expect(rowLayout(free(3))).toEqual({ bar: false, calls: false })
  expect(rowLayout(56 - 4 - ICON_W - TIME_W - PCT_W)).toEqual({ bar: true, calls: true })
  for (const depth of [0, 1, 2, 3]) {
    const l = rowLayout(free(depth))
    const used = 4 * (depth + 1) + ICON_W + 2 + (l.calls ? CALLS_W : 0) + TIME_W + PCT_W + (l.bar ? BAR_W : 0)
    expect({ depth, fits: used <= 40 }).toEqual({ depth, fits: true })
  }
})

test('a 40 columnas, subagentes de profundidad 2 y 3: sus categorías sin barra, y la más honda también sin llamadas', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => {
    await wait(10)
    return { result: {} }
  })
  on('agent.list', () => ({
    value: [
      { id: 'a1', cwd: ROOT, status: 'running', type: 'x', description: 'Uno' },
      { id: 'a2', cwd: ROOT, status: 'running', type: 'x', description: 'Dos', parentId: 'a1' },
      { id: 'a3', cwd: ROOT, status: 'running', type: 'x', description: 'Tres', parentId: 'a2' },
    ],
  }) as never)
  await $.command.run({ command: 'timings', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  for (const agentId of ['a2', 'a3']) await $.tool.run({ tool: 'Read', file_path: `${ROOT}/a.ts`, tool_use_id: `u-${agentId}`, agentId })
  const all = await texts($, 40)
  // Profundidad 2 conserva su 1; la 3 lo pierde. Ninguna lleva barra (solo main a 40 no tiene categorías).
  expect(all.filter(x => x === '1')).toHaveLength(1)
  expect(all.some(x => /[█░]/.test(x))).toBe(false)
})

test('un valor de vista de una versión anterior (el detalle de una categoría) se lee como Tree, sin escribir', async ($, on) => {
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  const writes: unknown[] = []
  on('state.get', (_, e) => ({ value: { value: (e as { key: string }).key === 'view' ? { agentId: 'main', categoryId: 'read' } : [], version: 1 } }) as never)
  on('state.set', (_, e) => {
    writes.push(e)
    return { value: { isSet: true, version: 2 } } as never
  })
  await $.turn.start({ text: 'hola', turnId: 't1' })
  const all = await texts($)
  expect(all.slice(0, 7)).toEqual(['Tree', ' │ ', 'Calls', ' │ ', 'Slowest', ' │ ', 'Groups'])
  expect(all).toContain('▾ ')
  expect(writes).toEqual([])
})

test('«Calls» titula la columna solo en main, cae con ella si no hay sitio, y ✦ reasoned solo si se ve un número de Thinking', async ($, on) => {
  steps(on, ['plain'])
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [{ id: 'a1', cwd: ROOT, status: 'running', type: 'x', description: 'Uno' }] }) as never)
  await $.command.run({ command: 'timings', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  // Sin Thinking con número todavía: sin ✦ en la leyenda.
  let all = await texts($)
  // Tras las pestañas (una se llama Calls), solo en la fila de main.
  expect(all.slice(7).filter(x => x === 'Calls')).toHaveLength(1)
  expect(all[all.lastIndexOf('main') + 1]).toBe('Calls')
  expect(all.some(x => x.includes('✦ reasoned'))).toBe(false)
  await step($)
  all = await texts($)
  expect(all.slice(all.indexOf('Thinking') + 1, all.indexOf('Thinking') + 3)).toEqual(['1', '·0✦'])
  expect(all.some(x => x.trim() === '✦ reasoned')).toBe(true)
  // Plegado main, su línea de Thinking no se ve: la leyenda ya no lo explica.
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'agent:main' })
  expect(await ui.find({ type: 'Text', text: /✦ reasoned/ })).toBeUndefined()
  await ui.press({ key: 'agent:main' })
  await ui.unmount()
  // Muy estrecho, sin sitio para la columna: tampoco su título.
  expect(rowLayout(24 - 2 - 2 - ICON_W - TIME_W - PCT_W, true).calls).toBe(false)
  expect((await texts($, 24)).slice(7)).not.toContain('Calls')
})
