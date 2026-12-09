import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { CALL_LABEL_MAX, CALL_LOG_SIZE, SLOWEST_SIZE, callLabel, latestCalls, newCallLog, newCallRecord, pushCall, pushSlowest, recordCall } from '../hooks/telemetry/calls'
import type { CallEntry } from '../hooks/telemetry/calls'
import { add, addPhase, loopOf, newStats } from '../hooks/telemetry/stats'
import { buildTree, flatten } from '../hooks/telemetry/tree'
import { textWidth } from '../hooks/ui/format'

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

/**
 * Lo menos que tarda `f` en `runs` intentos, en ms. Con la máquina cargada, un intento suelto puede
 * llevarse una pausa del recolector o del planificador; el mínimo mide el código, no la máquina.
 */
function fastest<T>(runs: number, f: () => T): { ms: number; out: T } {
  let best = { ms: Infinity, out: f() }
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now()
    const out = f()
    const ms = performance.now() - t0
    if (ms < best.ms) best = { ms, out }
  }
  return best
}

const call = (label: string, ms: number, agentId = 'main'): CallEntry => ({ agentId, at: 0, ms, label, category: 'read' })

test('el registro de llamadas es un buffer circular con tope: guarda las últimas, de la más reciente a la más antigua', async () => {
  const log = newCallLog(3)
  for (let i = 1; i <= 5; i++) pushCall(log, call(`c${i}`, 1))
  expect(log.items).toHaveLength(3)
  expect(latestCalls(log).map(c => c.label)).toEqual(['c5', 'c4', 'c3'])
  const few = newCallLog(3)
  pushCall(few, call('a', 1))
  pushCall(few, call('b', 1))
  expect(latestCalls(few).map(c => c.label)).toEqual(['b', 'a'])
  expect(latestCalls(log, 2).map(c => c.label)).toEqual(['c5', 'c4'])
  expect(newCallLog().size).toBe(200)
})

test('la etiqueta de una llamada: comando en una línea y recortado, ruta relativa al repo (o a su worktree), o la herramienta', async () => {
  expect(callLabel('Bash', { command: 'cd x &&\n  pnpm test' }, ROOT)).toBe('cd x && pnpm test')
  expect(callLabel('Bash', { command: 'x'.repeat(300) }, ROOT)).toHaveLength(CALL_LABEL_MAX)
  expect(callLabel('Read', { file_path: `${ROOT}/src/a.ts` }, ROOT)).toBe('src/a.ts')
  expect(callLabel('Edit', { file_path: `${ROOT}/.claude/worktrees/x/src/a.ts` }, ROOT)).toBe('src/a.ts')
  expect(callLabel('Write', { file_path: '/etc/hosts' }, ROOT)).toBe('/etc/hosts')
  expect(callLabel('WebFetch', { url: 'https://x' } as never, ROOT)).toBe('WebFetch')
})

test('columna ×N: llamadas de cada categoría; Thinking, Overhead y More no la llevan; el desglose va por tiempo', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 40_000, 3)
  addPhase(main, 'waiting', 10_000, 0)
  add(main.tools, 'Read', 20_000, 4)
  add(main.tools, 'bash:read:grep', 5_000, 2)
  add(main.tools, 'WebFetch', 100, 1)
  const lines = flatten(buildTree(s, 100_000))
  const cat = (re: RegExp) => lines.find(l => re.test(l.label))
  expect(cat(/Read\/search/)?.calls).toBe(6)
  expect(cat(/Read\/search/)?.category).toBe('read')
  expect(cat(/Read\/search/)?.owner).toBe('main')
  expect(cat(/Read\/search/)?.parts).toEqual([{ name: 'Read', ms: 20_000, calls: 4 }, { name: 'grep', ms: 5_000, calls: 2 }])
  expect(cat(/Thinking/)?.calls).toBeUndefined()
  expect(cat(/Thinking/)?.parts).toEqual([{ name: 'Reasoning', ms: 40_000 }, { name: 'Waiting for API', ms: 10_000 }])
  expect(cat(/Overhead/)?.calls).toBeUndefined()
  expect(cat(/More/)?.calls).toBeUndefined()
  expect(cat(/More/)?.category).toBeUndefined()
})

/** Los textos del panel, en orden. */
async function texts($: Engine, bodyColumns = 56): Promise<string[]> {
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } })
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  return all
}

const READS = ['cat a.ts', 'ls src', 'grep -n x b.ts', 'wc -l c.ts', 'head d.ts', 'tail e.ts']

/** main con 7 lecturas: el Read y seis Bash que leen, cada una con su sub. */
async function rig($: Engine, on: On) {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('clock.every', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => {
    await wait(15)
    return { result: {} }
  })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.tool.run({ tool: 'Read', file_path: `${ROOT}/src/a.ts`, tool_use_id: 'r0' })
  for (const [i, command] of READS.entries()) await $.tool.run({ tool: 'Bash', command, tool_use_id: `r${i + 1}` })
}

test('las llamadas van en su columna antes del tiempo (el número solo) y en 56 columnas la línea cabe', async ($, on) => {
  await rig($, on)
  const seen = await texts($)
  expect(seen.some(x => x.includes('×'))).toBe(false)
  // Solo el nombre (sin detalle al lado), y luego las llamadas; con rama, icono y columnas fijas cabe en 24.
  const name = seen.indexOf('Read/search')
  expect(name).toBeGreaterThan(-1)
  expect(seen[name + 1]).toBe('7')
  expect(textWidth('Read/search')).toBeLessThanOrEqual(56 - 4 - 3 - 5 - 8 - 6 - 9)
})

test('una categoría se despliega y se pliega con su línea: todas sus partes, sin More; se oculta con su agente plegado', async ($, on) => {
  await rig($, on)
  const ui = await $.ui.mount(PANE)
  // Las partes: textos sangrados que no estaban antes de desplegar (los detalles de las líneas sí).
  const before = new Set((await ui.findAll({ type: 'Text' })).map(t => t.text))
  const parts = async () => (await ui.findAll({ type: 'Text', text: /^ {2}\S/ })).map(t => t.text).filter(x => !before.has(x))
  await ui.press({ key: 'cat:main:read' })
  const shown = await parts()
  expect(shown).toHaveLength(7)
  expect(shown.some(x => x.includes('More'))).toBe(false)
  expect(await ui.find({ type: 'Text', text: /All calls/ })).toBeUndefined()
  // Plegar main esconde también lo desplegado; al desplegarlo vuelve.
  await ui.press({ key: 'agent:main' })
  expect(await parts()).toHaveLength(0)
  await ui.press({ key: 'agent:main' })
  expect(await parts()).toHaveLength(7)
  await ui.press({ key: 'cat:main:read' })
  expect(await parts()).toHaveLength(0)
  await ui.unmount()
})

test('pestañas: Calls en orden y con su etiqueta, Slowest, Groups; se vuelve a Tree y /clear vuelve a Tree', async ($, on) => {
  await rig($, on)
  const ui = await $.ui.mount(PANE)
  const all = async () => (await ui.findAll({ type: 'Text' })).map(t => t.text)
  // Las pestañas arriba; la activa, Tree.
  expect((await all()).slice(0, 7)).toEqual(['Tree', ' │ ', 'Calls', ' │ ', 'Slowest', ' │ ', 'Groups'])
  await ui.press({ key: 'tab:calls' })
  let seen = await all()
  // Cada llamada: hora, agente, emoji, etiqueta y duración; la más reciente arriba.
  // Tras las pestañas (solo main: sin selector de agente).
  const first = seen.indexOf('Groups') + 1
  expect(seen[first]).toMatch(/^\d\d:\d\d$/)
  expect(seen.slice(first + 1, first + 3)).toEqual(['main', '📖'])
  const labels = seen.slice(first).filter((_, i) => i % 5 === 3)
  expect(labels).toEqual([...READS].reverse().concat('src/a.ts'))
  expect(seen.slice(first).filter((_, i) => i % 5 === 4).every(x => /^\d+\.\ds$/.test(x))).toBe(true)
  await ui.press({ key: 'tab:slowest' })
  seen = await all()
  expect(seen.slice(seen.indexOf('Groups') + 1).filter(x => /^\d+\.\ds$/.test(x))).toHaveLength(7)
  await ui.press({ key: 'tab:groups' })
  seen = await all()
  expect(seen).toContain('Read/search')
  expect(seen).toContain('7')
  // Todas sus partes, sin el tope de 5 del árbol.
  for (const name of ['Read', 'cat', 'ls', 'grep', 'wc', 'head', 'tail']) expect({ name, seen: seen.includes(name) }).toEqual({ name, seen: true })
  await ui.press({ key: 'tab:tree' })
  expect(await ui.find({ type: 'Text', text: /^▾ $/ })).toBeDefined()
  await ui.press({ key: 'tab:calls' })
  await ui.unmount()
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  const after = await texts($)
  expect(after).toContain('▾ ')
  expect(after).not.toContain('No calls yet.')
})

test('las etiquetas se guardan tal cual, como en la conversación, en una línea', async () => {
  expect(callLabel('Bash', { command: 'GITHUB_TOKEN=ghp_123  gh pr list\n  --state open' }, ROOT)).toBe('GITHUB_TOKEN=ghp_123 gh pr list --state open')
})

test('Slowest guarda las 20 más lentas, de mayor a menor; una más rápida que la última con la lista llena se descarta', async () => {
  const list: CallEntry[] = []
  for (const ms of [5, 1, 9, 3, 7]) pushSlowest(list, call(`m${ms}`, ms), 3)
  expect(list.map(c => c.ms)).toEqual([9, 7, 5])
  const before = [...list]
  pushSlowest(list, call('lenta no', 2), 3)
  expect(list).toEqual(before)
  expect(SLOWEST_SIZE).toBe(20)
})

test('rendimiento: tras 10.000 llamadas el buffer tiene 200 y Slowest 20, y registrar cuesta poco', async () => {
  const r = newCallRecord()
  const entries = Array.from({ length: 10_000 }, (_, i) => call(`c${i}`, (i * 7919) % 10_007, i % 2 ? 'a1' : 'main'))
  // Cada llamada, como en tool.run: su etiqueta (un Bash realista) y el registro.
  const command = 'cd /home/u/repos/app && GITHUB_TOKEN=ghp_abc123 gh pr list --state open --json number,title | jq ".[] | .title"'
  for (const e of entries) recordCall(r, { ...e, label: callLabel('Bash', { command }, ROOT) })
  // Lo que cuesta, el mejor de 3 tandas de 10.000 (cada una sobre un registro nuevo), en µs por llamada.
  const batch = () => {
    const fresh = newCallRecord()
    for (const e of entries) recordCall(fresh, { ...e, label: callLabel('Bash', { command }, ROOT) })
  }
  const perCall = (fastest(3, batch).ms * 1000) / entries.length
  expect(r.log.items).toHaveLength(CALL_LOG_SIZE)
  expect(r.slowest).toHaveLength(SLOWEST_SIZE)
  expect(r.slowest.every((c, i, a) => i === 0 || (a[i - 1]?.ms ?? 0) >= c.ms)).toBe(true)
  expect(r.slowest[0]?.ms).toBe(Math.max(...entries.map(e => e.ms)))
  expect(latestCalls(r.log, 1)[0]?.label).toBe(command)
  // Suele ser 5-15 µs; 200 deja margen a una máquina cargada y sigue cazando algo cuadrático (ms por llamada).
  expect(perCall).toBeLessThan(200)
})

test('la etiqueta no crece con el comando: un blob de 50k o una ruta de 4k tardan poco (el mejor de 5, menos de 20 ms)', async () => {
  const blob = 'QUJD'.repeat(12_500)
  const path = `${ROOT}/${'carpeta/'.repeat(500)}a.ts`
  // El mejor de 5 intentos. Hoy tarda décimas de ms; un recorte que crezca con el comando (o una regex que
  // retroceda) tardaría decenas o cientos con 50k caracteres: el límite de 20 ms sigue cazándolo.
  const time = (f: () => string) => fastest(5, f)
  const echo = time(() => callLabel('Bash', { command: `echo ${blob} | base64 -d > x` }, ROOT))
  expect(echo.out).toHaveLength(CALL_LABEL_MAX)
  expect(echo.ms).toBeLessThan(20)
  const tokenish = time(() => callLabel('Bash', { command: `echo ${'a_token'.repeat(7_000)}` }, ROOT))
  expect(tokenish.ms).toBeLessThan(20)
  const read = time(() => callLabel('Read', { file_path: path }, ROOT))
  expect(read.out.endsWith('carpeta/a.ts')).toBe(true)
  expect(read.ms).toBeLessThan(20)
})
