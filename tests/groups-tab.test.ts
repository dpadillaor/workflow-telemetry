import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { addPhase, loopOf, newStats } from '../hooks/telemetry/stats'
import { buildAgentFilter } from '../hooks/telemetry/view'
import { agentChoice, choiceWidth } from '../hooks/ui/agent-filter'
import { nextOption } from '../hooks/ui/panel-state'
import { CALLS_W, callsText, reasonedText, textWidth } from '../hooks/ui/format'

const ROOT = '/home/u/repos/app'
const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {} },
} as const

/** Un elemento tal como lo da `findAll`: tipo, props, texto e hijos (textos u otros elementos). */
type El = { type: string; key?: string; props: Record<string, unknown>; text: string; children: unknown[] }
const isEl = (x: unknown): x is El => typeof x === 'object' && x !== null && 'type' in x

/** El texto de un elemento y sus hijos (los hijos anidados no traen `text`). */
const textOf = (x: unknown): string => (typeof x === 'string' ? x : isEl(x) ? (x.children ?? []).map(textOf).join('') : '')

/**
 * Dónde acaba (columna, sin incluirla) cada hijo de una fila dibujada de `columns`: los de ancho fijo
 * ocupan su `width` y el que crece se queda con lo que sobra, como hace el motor con una fila.
 */
function cellEnds(row: El, columns: number): { text: string; end: number }[] {
  const kids = row.children.filter(isEl)
  const widthOf = (k: El) => k.props?.width
  const fixed = kids.reduce((n, k) => n + (typeof widthOf(k) === 'number' ? (widthOf(k) as number) : 0), 0)
  let at = 0
  return kids.map(k => {
    const w = widthOf(k)
    at += typeof w === 'number' ? w : columns - fixed
    return { text: textOf(k), end: at }
  })
}

/** Las columnas donde acaban el texto de llamadas y el de tiempo de una fila (van alineados a la derecha). */
function callsAndTime(row: El, columns: number): { calls: number; time: number } {
  const cells = cellEnds(row, columns)
  const t = cells.findIndex(c => /^(\d+:)?\d+:\d\d$|^\d+h\d\d$/.test(c.text))
  return { calls: cells[t - 1]?.end ?? -1, time: cells[t]?.end ?? -1 }
}

async function rigGroups($: Engine, on: On) {
  on('session.cwd', () => ({ value: ROOT }))
  on('agent.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => ({ result: {} }))
  steps(on, { main: 900 })
  await $.turn.start({ text: 'hola', turnId: 't1' })
  for (let i = 0; i < 2; i++) {
    for await (const _ of $.turn.step({ turnId: 't1', index: i, model: 'claude-sonnet-5-5', messageCount: 2 })) {
      // nada
    }
  }
  await $.tool.run({ tool: 'Read', file_path: `${ROOT}/a.ts`, tool_use_id: 'r1' })
  await $.tool.run({ tool: 'Bash', command: 'git status', tool_use_id: 'b1' })
}

test('Groups alineado, en lo dibujado: las llamadas y el tiempo de cada cabecera acaban donde los de sus partes, a 56, 40, 36, 35 y 24', async ($, on) => {
  await rigGroups($, on)
  for (const columns of [56, 40, 36, 35, 24]) {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: columns } })
    await ui.press({ key: 'tab:groups' })
    const boxes = (await ui.findAll({ type: 'Box' })) as unknown as El[]
    const heads = boxes.filter(b => /^g:\d+$/.test(b.key ?? ''))
    // Lo de ancho fijo de cada fila cabe en el panel (el nombre se queda con lo que sobra).
    for (const row of boxes.filter(b => /^[gp]:/.test(b.key ?? ''))) {
      const fixed = row.children.filter(isEl).reduce((n, k) => n + (typeof k.props?.width === 'number' ? (k.props.width as number) : 0), 0)
      expect({ columns, row: row.key, fits: fixed <= columns }).toEqual({ columns, row: row.key, fits: true })
    }
    let checked = 0
    for (const h of heads) {
      const i = (h.key ?? '').slice(2)
      const head = callsAndTime(h, columns)
      // Las dos columnas se encontraron, en su sitio: el tiempo acaba tras las llamadas.
      expect(head.calls).toBeGreaterThan(0)
      expect(head.time - head.calls).toBe(8)
      for (const p of boxes.filter(b => (b.key ?? '').startsWith(`p:${i}:`))) {
        expect({ columns, row: p.key, ...callsAndTime(p, columns) }).toEqual({ columns, row: p.key, ...head })
        checked++
      }
    }
    // Read/search y Git tienen partes: se comprobó algo a cada ancho.
    expect(checked).toBeGreaterThan(1)
    await ui.unmount()
  }
})

test('Thinking en Groups: en su fila solo `2·0✦`, sin «requests» ni «avg»', async ($, on) => {
  await rigGroups($, on)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:groups' })
  const boxes = (await ui.findAll({ type: 'Box' })) as unknown as El[]
  const thinking = boxes.find(b => /^g:\d+$/.test(b.key ?? '') && b.text.includes('Thinking'))
  await ui.unmount()
  expect(thinking).toBeDefined()
  expect(thinking!.text).toContain(`2${reasonedText(0)}`)
  expect(thinking!.text).not.toContain('requests')
  expect(thinking!.text).not.toContain('avg')
  // `999·999✦` también deja un hueco antes del tiempo.
  expect(textWidth(`${callsText(999)}${reasonedText(999)}`)).toBeLessThan(CALLS_W)
})

/** Cada paso responde con estos tokens de salida, por agente. */
function steps(on: On, output: Record<string, number>) {
  on('turn.step', async function* (_, e) {
    const usage = { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output[e.agentId ?? 'main'] ?? 0, model: 'claude-sonnet-5-5' }
    yield { kind: 'text', index: 0, text: 'hola' } as never
    yield { kind: 'stop', stopReason: 'end_turn', usage } as never
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage } as never
  })
}

test('filtro por agente en Groups: All por defecto, cicla por main y cada subagente, solo sus partes y sus tokens', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('agent.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => ({ result: {} }))
  steps(on, { main: 900, a1: 450 })
  await $.turn.start({ text: 'hola', turnId: 't1' })
  for (const agentId of [undefined, 'a1']) {
    for await (const _ of $.turn.step({ turnId: 't1', index: 1, model: 'claude-sonnet-5-5', messageCount: 2, agentId })) {
      // nada
    }
  }
  await $.tool.run({ tool: 'Read', file_path: `${ROOT}/a.ts`, tool_use_id: 'r1' })
  await $.tool.run({ tool: 'Grep', pattern: 'x', tool_use_id: 'g1', agentId: 'a1' } as never)
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:groups' })
  const seen = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text.trimEnd())

  // El selector va en un marco como la leyenda: ◀ al principio, el nombre en lo que sobra y ▶ al final.
  const frame = (await ui.find({ type: 'Box', key: 'filter' })) as unknown as El
  expect(frame.props).toMatchObject({ borderStyle: 'round', borderDimColor: true, paddingX: 1 })
  const inner = frame.children.filter(isEl)
  expect([inner[0]?.props?.key, inner[1]?.props?.flexGrow, inner[2]?.props?.key]).toEqual(['filter:prev', 1, 'filter:next'])
  let all = await seen()
  expect(all).toContain('All')
  expect(all).toContain('Read')
  expect(all).toContain('Grep')
  expect(all.at(-1)).toBe('↓ 1.4k')

  await ui.press({ key: 'filter:next' })
  all = await seen()
  expect(all).toContain('main (1/2)')
  expect(all).toContain('Read')
  expect(all).not.toContain('Grep')
  expect(all.at(-1)).toBe('↓ 900')

  await ui.press({ key: 'filter:next' })
  all = await seen()
  expect(all.some(x => x.endsWith('(2/2)'))).toBe(true)
  expect(all).not.toContain('Read')
  expect(all).toContain('Grep')
  expect(all.at(-1)).toBe('↓ 450')

  // Tras el último, vuelta a All; hacia atrás desde All, el último.
  await ui.press({ key: 'filter:next' })
  expect(await seen()).toContain('All')
  await ui.press({ key: 'filter:prev' })
  expect((await seen()).some(x => x.endsWith('(2/2)'))).toBe(true)
  await ui.unmount()
})

test('un agente elegido que ya no existe (tras un /clear) vuelve a All; el nombre largo se recorta con «…»', async () => {
  const s = newStats(0)
  const a = loopOf(s, 'a1')
  a.name = 'un subagente con un nombre larguísimo que no cabe'
  addPhase(a, 'thinking', 1_000, 1)
  expect(agentChoice(buildAgentFilter(s, 'a1'), 30).trimEnd()).toMatch(/…\s\(2\/2\)$/)
  const gone = buildAgentFilter(newStats(0), 'a1')
  expect(gone.agentId).toBeUndefined()
  expect(agentChoice(gone, 56).trimEnd()).toBe('All')
  // Ancho fijo: All, un nombre corto y uno largo ocupan lo mismo, así ◀ y ▶ no se mueven.
  for (const columns of [56, 30, 24]) {
    const widths = [buildAgentFilter(s), buildAgentFilter(s, 'main'), buildAgentFilter(s, 'a1')].map(v => textWidth(agentChoice(v, columns)))
    expect(widths).toEqual([choiceWidth(columns), choiceWidth(columns), choiceWidth(columns)])
  }
  expect(choiceWidth(56)).toBe(56 - 4 - 4 - 6)
  // El ciclo: '' (All), y los agentes en orden; uno desconocido cuenta como All.
  expect(nextOption(['main', 'a1'], '', 1)).toBe('main')
  expect(nextOption(['main', 'a1'], 'a1', 1)).toBe('')
  expect(nextOption(['main', 'a1'], '', -1)).toBe('a1')
  expect(nextOption(['main'], 'gone', 1)).toBe('main')
})

test('atajos: 1 a 4 cambian de pestaña y , . el agente de Groups; ninguno se repite', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('agent.list', () => ({ value: [] }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => ({ result: {} }))
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.tool.run({ tool: 'Read', file_path: `${ROOT}/a.ts`, tool_use_id: 'r1' })
  await $.tool.run({ tool: 'Grep', pattern: 'x', tool_use_id: 'g1', agentId: 'a1' } as never)
  const ui = await $.ui.mount(PANE)
  const hotkeys = async () => {
    const buttons = (await ui.findAll({ type: 'Button' })) as unknown as El[]
    return new Map(buttons.filter(b => typeof b.props.hotkey === 'string').map(b => [b.props.hotkey as string, b.key ?? '']))
  }
  // El atajo de un botón lo pulsa: aquí se pulsa el botón que lleva ese atajo.
  const pressHotkey = async (k: string) => ui.press({ key: (await hotkeys()).get(k) ?? `sin atajo ${k}` })
  const underlined = async () => (await ui.findAll({ type: 'Text' })).find(t => t.props.underline)?.text
  expect([...(await hotkeys()).entries()]).toEqual([['1', 'tab:tree'], ['2', 'tab:calls'], ['3', 'tab:slowest'], ['4', 'tab:groups']])
  await pressHotkey('2')
  expect(await underlined()).toBe('Calls')
  await pressHotkey('3')
  expect(await underlined()).toBe('Slowest')
  await pressHotkey('4')
  expect(await underlined()).toBe('Groups')
  // En Groups, además , y .; los botones de desplegar del árbol no llevan atajo: nada choca.
  const keys = await hotkeys()
  expect([...keys.keys()].sort()).toEqual([',', '.', '1', '2', '3', '4'])
  const choice = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text.trimEnd()).find(x => x === 'All' || /\(\d+\/\d+\)$/.test(x))
  expect(await choice()).toBe('All')
  await pressHotkey('.')
  expect(await choice()).toBe('main (1/2)')
  await pressHotkey(',')
  expect(await choice()).toBe('All')
  await pressHotkey(',')
  expect(await choice()).toMatch(/\(2\/2\)$/)
  await pressHotkey('1')
  expect(await underlined()).toBe('Tree')
  expect([...(await hotkeys()).keys()].sort()).toEqual(['1', '2', '3', '4'])
  await ui.unmount()
})
