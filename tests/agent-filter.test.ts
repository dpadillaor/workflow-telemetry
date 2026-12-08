import { expect, test } from 'claude-code/testing'

import { AGENT_LOG_SIZE, CALL_LOG_SIZE, DONE_LOG_SIZE, SLOWEST_SIZE, callsOf, latestCalls, newCallRecord, recordCall, trimAgentCalls } from '../hooks/telemetry/calls'
import { choiceWidth } from '../hooks/ui/agent-filter'
import { labelRoom } from '../hooks/ui/calls'
import type { CallEntry } from '../hooks/telemetry/calls'

const ROOT = '/home/u/repos/app'
const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 60 }, view: {} },
} as const

test('un filtro para Calls, Slowest y Groups: elegido en Groups, sigue en Calls; filtran, sin la columna del agente; All lo muestra todo', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('agent.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => ({ result: {} }))
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.tool.run({ tool: 'Bash', command: 'ls main.ts', tool_use_id: 'm1' })
  await $.tool.run({ tool: 'Bash', command: 'ls builder.ts', tool_use_id: 'b1', agentId: 'a1' })
  await $.tool.run({ tool: 'Bash', command: 'ls builder2.ts', tool_use_id: 'b2', agentId: 'a1' })
  const ui = await $.ui.mount(PANE)
  const seen = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text.trimEnd())

  // All: todas las llamadas, con su agente.
  await ui.press({ key: 'tab:calls' })
  let all = await seen()
  expect(all).toContain('All')
  expect(all.filter(x => x.endsWith('.ts'))).toEqual(['ls builder2.ts', 'ls builder.ts', 'ls main.ts'])
  expect(all).toContain('main')

  // En Groups se elige el segundo agente (a1)…
  await ui.press({ key: 'tab:groups' })
  await ui.press({ key: 'filter:next' })
  await ui.press({ key: 'filter:next' })
  expect((await seen()).some(x => x.endsWith('(2/2)'))).toBe(true)

  // …y Calls sigue filtrado por él: solo sus llamadas, sin la columna del agente.
  await ui.press({ key: 'tab:calls' })
  all = await seen()
  expect(all.some(x => x.endsWith('(2/2)'))).toBe(true)
  expect(all.filter(x => x.endsWith('.ts'))).toEqual(['ls builder2.ts', 'ls builder.ts'])
  expect(all).not.toContain('main')

  // Slowest también, con los mismos atajos: `,` vuelve a main.
  await ui.press({ key: 'tab:slowest' })
  all = await seen()
  expect(all.filter(x => x.endsWith('.ts')).sort()).toEqual(['ls builder.ts', 'ls builder2.ts'])
  await ui.press({ key: 'filter:prev' })
  all = await seen()
  expect(all).toContain('main (1/2)')
  expect(all.filter(x => x.endsWith('.ts'))).toEqual(['ls main.ts'])
  await ui.unmount()
})

const entry = (agentId: string, ms: number): CallEntry => ({ agentId, at: 0, ms, label: `c${ms}`, category: 'read' })

test('memoria acotada: 50 agentes con 1.000 llamadas cada uno guardan 200 de todos, 20 lentas, y 50 + 20 por agente', async () => {
  const r = newCallRecord()
  const agents = Array.from({ length: 50 }, (_, i) => `a${i}`)
  for (let n = 0; n < 1_000; n++) for (const [i, a] of agents.entries()) recordCall(r, entry(a, (n * 7919 + i * 104_729) % 100_003))
  expect(r.log.items).toHaveLength(CALL_LOG_SIZE)
  expect(r.slowest).toHaveLength(SLOWEST_SIZE)
  expect(r.byAgent.size).toBe(50)
  for (const own of r.byAgent.values()) {
    expect(own.log.items).toHaveLength(AGENT_LOG_SIZE)
    expect(own.slowest).toHaveLength(SLOWEST_SIZE)
  }
  // Las listas comparten las entradas: en memoria, como mucho 200 + (50 + 20) × agentes llamadas distintas.
  const distinct = new Set<CallEntry>([...r.log.items, ...r.slowest, ...[...r.byAgent.values()].flatMap(o => [...o.log.items, ...o.slowest])])
  expect(distinct.size).toBeLessThanOrEqual(CALL_LOG_SIZE + SLOWEST_SIZE + (AGENT_LOG_SIZE + SLOWEST_SIZE) * agents.length)
  // Un agente poco activo no sale vacío aunque los demás llenen el buffer común.
  recordCall(r, entry('quiet', 1))
  for (let n = 0; n < 500; n++) recordCall(r, entry('a0', 2))
  expect(latestCalls(r.log).some(c => c.agentId === 'quiet')).toBe(false)
  expect(latestCalls(callsOf(r, 'quiet').log).map(c => c.label)).toEqual(['c1'])
  expect(callsOf(r, 'nadie').log.items).toHaveLength(0)
})

test('con solo main no hay selector (All y main serían lo mismo); con poco alto, una fila sin marco, ◀ y ▶ en los extremos', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('agent.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => ({ result: {} }))
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.tool.run({ tool: 'Bash', command: 'ls main.ts', tool_use_id: 'm1' })
  let ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:calls' })
  expect(await ui.find({ type: 'Box', key: 'filter' })).toBeUndefined()
  await ui.unmount()
  await $.tool.run({ tool: 'Bash', command: 'ls builder.ts', tool_use_id: 'b1', agentId: 'a1' })
  ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 8 } } })
  await ui.press({ key: 'tab:calls' })
  const filter = (await ui.find({ type: 'Box', key: 'filter' })) as unknown as { props: Record<string, unknown>; children: { props?: Record<string, unknown> }[] }
  expect(filter.props.borderStyle).toBeUndefined()
  const inner = filter.children.filter(c => typeof c === 'object')
  expect([inner[0]?.props?.key, inner[1]?.props?.flexGrow, inner[2]?.props?.key]).toEqual(['filter:prev', 1, 'filter:next'])
  // Ancho fijo también en compacto: sin el marco, 4 columnas más para el nombre.
  expect(choiceWidth(56, true)).toBe(choiceWidth(56) + 4)
  // bodyRows 8: margen y pestañas, el selector (1 fila) y las dos llamadas, sin «… more».
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  expect(texts.filter(x => x.startsWith('ls '))).toEqual(['ls builder.ts', 'ls main.ts'])
  await ui.unmount()
})

test('un agente que termina se queda con sus 20 recientes; sus 20 más lentas no se tocan', async ($, on) => {
  const r = newCallRecord()
  for (let i = 0; i < AGENT_LOG_SIZE; i++) recordCall(r, entry('a1', i))
  const slowest = [...callsOf(r, 'a1').slowest]
  trimAgentCalls(r, 'a1')
  expect(latestCalls(callsOf(r, 'a1').log).map(c => c.ms)).toEqual(Array.from({ length: DONE_LOG_SIZE }, (_, i) => AGENT_LOG_SIZE - 1 - i))
  expect(callsOf(r, 'a1').slowest).toEqual(slowest)
  // Si sigue trabajando, vuelve a crecer hasta AGENT_LOG_SIZE.
  for (let i = 0; i < AGENT_LOG_SIZE; i++) recordCall(r, entry('a1', 1_000 + i))
  expect(callsOf(r, 'a1').log.items).toHaveLength(AGENT_LOG_SIZE)

  // Y por el motor: al acabar el turno del subagente.
  on('session.cwd', () => ({ value: ROOT }))
  on('agent.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('clock.after', () => ({ value: undefined }) as never)
  on('tool.run', async () => ({ result: {} }))
  await $.turn.start({ text: 'hola', turnId: 't1', agentId: 'a1' } as never)
  for (let i = 0; i < 30; i++) await $.tool.run({ tool: 'Bash', command: `echo ${i}`, tool_use_id: `u${i}`, agentId: 'a1' })
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', agentId: 'a1' } as never)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:calls' })
  await ui.press({ key: 'filter:next' })
  await ui.press({ key: 'filter:next' })
  const echoes = (await ui.findAll({ type: 'Text' })).map(t => t.text).filter(x => x.startsWith('echo'))
  await ui.unmount()
  expect(echoes).toHaveLength(DONE_LOG_SIZE)
  expect(echoes[0]).toBe('echo 29')
})

test('Calls vuelve a All tras un /clear; sin la columna del agente la etiqueta gana su ancho', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('clock.after', () => ({ value: undefined }) as never)
  on('agent.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => ({ result: {} }))
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.tool.run({ tool: 'Bash', command: 'ls main.ts', tool_use_id: 'm1' })
  await $.tool.run({ tool: 'Bash', command: 'ls builder.ts', tool_use_id: 'b1', agentId: 'a1' })
  let ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:calls' })
  await ui.press({ key: 'filter:prev' })
  expect((await ui.findAll({ type: 'Text' })).some(t => t.text.trimEnd().endsWith('(2/2)'))).toBe(true)
  await ui.unmount()
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  // Otro subagente tras el /clear: hay selector, y está en All (a1 ya no existe).
  await $.tool.run({ tool: 'Bash', command: 'ls main.ts', tool_use_id: 'm2' })
  await $.tool.run({ tool: 'Bash', command: 'ls other.ts', tool_use_id: 'o1', agentId: 'a2' })
  ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:calls' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text.trimEnd())
  await ui.unmount()
  expect(texts).toContain('All')
  expect(texts.filter(x => x.startsWith('ls '))).toEqual(['ls other.ts', 'ls main.ts'])
  expect(labelRoom(40, false)).toBe(labelRoom(40) + 11)
})
