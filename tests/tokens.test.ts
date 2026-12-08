import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { addPhase, addUsage, loopOf, newStats } from '../hooks/telemetry/stats'
import { buildTree, flatten } from '../hooks/telemetry/tree'
import { visibleLines } from '../hooks/ui/collapse'
import { compactTokens } from '../hooks/ui/format'

const usage = (input: number, created: number, read: number, output: number) =>
  ({ input_tokens: input, cache_creation_input_tokens: created, cache_read_input_tokens: read, output_tokens: output })

test('los tokens salen compactos: 950, 12.3k, 161k, 1.2M', async () => {
  expect([0, 950, 1_000, 1_234, 12_300, 23_000, 99_900, 161_400, 999_000, 1_200_000, 2_000_000].map(compactTokens))
    .toEqual(['0', '950', '1k', '1.2k', '12.3k', '23k', '99.9k', '161k', '999k', '1.2M', '2M'])
})

test('contexto = entrada de la última petición; salida = suma de todas', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  addUsage(main, usage(10, 1_000, 50_000, 300))
  addUsage(main, usage(5, 200, 160_000, 700))
  expect([main.contextTokens, main.outputTokens]).toEqual([160_205, 1_000])
})

/** main con una categoría y un subagente con la suya; tokens en los dos. */
function tree(withTokens: boolean) {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 100_000, 1)
  const sub = loopOf(s, 'a1', 0)
  Object.assign(sub, { description: 'Fix bugs', status: 'done', lifeMs: 10_000 })
  addPhase(sub, 'thinking', 10_000, 1)
  if (withTokens) {
    addUsage(main, usage(0, 0, 410_000, 310_000))
    addUsage(sub, usage(1_000, 0, 160_000, 23_000))
  }
  return flatten(buildTree(s, 100_000))
}

const shape = (ls: ReturnType<typeof tree>) =>
  ls.map(l => `${l.branch}${l.kind === 'tokens' ? `≡${l.tokens?.context} ↓${l.tokens?.output}` : l.kind === 'gap' ? '' : l.label}`)

test('la línea de tokens va bajo las categorías de cada agente, antes del hueco y sus subagentes', async () => {
  expect(shape(tree(true))).toEqual([
    'main',
    '│   🧠 Thinking',
    '│   ≡410000 ↓310000',
    '│',
    '└─▶ Fix bugs',
    '        🧠 Thinking',
    '        ≡161000 ↓23000',
  ])
})

test('sin datos no hay línea de tokens; plegado, tampoco', async () => {
  expect(tree(false).some(l => l.kind === 'tokens')).toBe(false)
  expect(shape(visibleLines(tree(true), new Set(['a1'])))).toEqual([
    'main', '│   🧠 Thinking', '│   ≡410000 ↓310000', '│', '└─▶ Fix bugs',
  ])
})

const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

/** Cada paso del modelo responde con estos tokens, en el trozo `stop` y en el resultado. */
function steps(on: On, byAgent: Record<string, ReturnType<typeof usage>>) {
  on('turn.step', async function* (_, e) {
    const u = { ...byAgent[e.agentId ?? 'main']!, model: 'claude-sonnet-5-5' }
    yield { kind: 'stop', stopReason: 'end_turn', usage: u } as never
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: u } as never
  })
}

test('main y cada subagente con sus propios tokens, de sus pasos (sin contar dos veces)', async ($, on) => {
  steps(on, { main: usage(5, 1_000, 160_000, 900), a1: usage(0, 0, 12_300, 450) })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  const step = async (agentId?: string) => {
    for await (const _ of $.turn.step({ turnId: 't', index: 1, model: 'claude-sonnet-5-5', messageCount: 2, agentId })) {
      // nada
    }
  }
  const texts = async () => {
    const ui = await $.ui.mount(PANE)
    const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
    await ui.unmount()
    return all
  }
  expect((await texts()).some(x => x.startsWith('≡'))).toBe(false)
  await step()
  await step()
  await step('a1')
  const all = await texts()
  expect(all.filter(x => /^[≡↓]/.test(x))).toEqual(['≡ 161k', '↓ 1.8k', '≡ 12.3k', '↓  450'])
})

test('tras compactar, el contexto de main es el de después; la salida no cambia', async ($, on) => {
  steps(on, { main: usage(5, 1_000, 409_000, 900) })
  on('ui.open', () => ({ value: { isPlaced: true } }))
  // El engine compacta: el resumidor gastó sus propios tokens, que no son de main.
  on('session.compact', () => ({ messages: [{ role: 'user', text: 'resumen', toolUses: [] }], tokensBefore: 410_005, tokensAfter: 30_000, usage: usage(400_000, 0, 0, 5_000) }))
  for await (const _ of $.turn.step({ turnId: 't', index: 1, model: 'claude-sonnet-5-5', messageCount: 2 })) {
    // nada
  }
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'hola', toolUses: [] }] } as never)
  const ui = await $.ui.mount(PANE)
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  expect(all.filter(x => /^[≡↓]/.test(x))).toEqual(['≡  30k', '↓  900'])
})
