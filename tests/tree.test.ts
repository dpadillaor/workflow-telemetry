import { expect, test } from 'claude-code/testing'

import { CATEGORY_LABEL } from '../hooks/telemetry/categories'
import { shortModel } from '../hooks/telemetry/names'
import { add, addPhase, askFor, loopOf, newStats, queueFor, toolEnd, toolStart, waitFor } from '../hooks/telemetry/stats'
import { buildTree, flatten } from '../hooks/telemetry/tree'
import { statusColor, statusIcon } from '../hooks/ui/format'
import type { TreeLine } from '../types'

/** Lo que más tiempo comió en una categoría (sus dos primeras partes con llamadas): su desglose. */
const top = (l: TreeLine): string =>
  (l.parts ?? []).filter(p => p.calls !== undefined).slice(0, 2).map(p => (p.calls ? `${p.name} ×${p.calls}` : p.name)).join(', ')

test('el árbol cuelga cada subagente de quien lo lanzó, con sus categorías', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 320_500 // ya sin la espera al subagente, que pausa su cronómetro
  addPhase(main, 'thinking', 240_000, 10)
  add(main.tools, 'bash:gate:check.sh --fast', 80_000, 4)
  add(main.tools, 'Agent', 300_000, 1) // nunca sale como categoría
  add(main.tools, 'Read', 500, 3) // < 1 %: se ve igual, en su línea

  const builder = loopOf(s, 'a1', 0)
  Object.assign(builder, { type: 'general-purpose', description: 'Build feature X', isWorktree: true, status: 'done', lifeMs: 320_000 })
  addPhase(builder, 'thinking', 100_000, 4)
  add(builder.tools, 'bash:tests:pnpm vitest', 50_000, 6)

  const reviewer = loopOf(s, 'a2', 0)
  Object.assign(reviewer, { parentId: 'a1', type: 'code-reviewer', status: 'running', lifeMs: 55_000 })
  reviewer.promptHead = 'Revisa el diff de feature…'
  add(reviewer.tools, 'Read', 20_000, 12)
  add(reviewer.tools, 'Grep', 5_000, 3)

  const lines = flatten(buildTree(s, 750_000)).map(l =>
    l.kind === 'gap' ? l.branch : `${l.branch}${l.kind === 'agent' ? `${statusIcon(l)} 🤖 ` : ''}${l.label}${top(l) ? ` (${top(l)})` : ''}`,
  )
  expect(lines).toEqual([
    '● 🤖 main',
    '│   🧠 Thinking',
    '│   🚦 Quality gate (check.sh --fast ×4)',
    '│   📖 Read/search (Read ×3)',
    '│',
    '└─▶ ● 🤖 Build feature X',
    '    │   🧠 Thinking',
    '    │   🧪 Tests (pnpm vitest ×6)',
    '    │   🔩 Overhead',
    '    │',
    '    └─▶ ● 🤖 Revisa el diff de feature…',
    '            📖 Read/search (Read ×12, Grep ×3)',
    '            🔩 Overhead',
  ])
})

test('el modelo de cada agente sale corto y con su esfuerzo', async () => {
  expect(shortModel('claude-sonnet-5-5')).toBe('sonnet 5.5')
  expect(shortModel('claude-opus-5-5[1m]')).toBe('opus 5.5')
  expect(shortModel('claude-haiku-5-5')).toBe('haiku 5.5')
  expect(shortModel('haiku')).toBe('haiku')
  expect(shortModel('gpt-x')).toBe('gpt-x')

  const s = newStats(0)
  Object.assign(loopOf(s, undefined), { model: 'claude-opus-5-5', effort: 'high' })
  Object.assign(loopOf(s, 'h1', 0), { type: 'Explore', description: 'probar', model: 'claude-haiku-5-5', lifeMs: 1000 })
  const lines = flatten(buildTree(s, 10_000))
  expect(lines.filter(l => l.kind === 'agent').map(l => l.model)).toEqual(['Opu-5.5-High', 'Hak-5.5'])
})

test('los % de main son sobre su tiempo trabajando, no sobre el reloj', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000 // 100 s de turnos en una sesión de 1 h de reloj
  addPhase(main, 'thinking', 60_000, 5)
  add(main.tools, 'bash:tests:pnpm vitest', 30_000, 2)
  const lines = flatten(buildTree(s, 3_600_000))
  expect(lines[0]?.ms).toBe(100_000)
  expect(lines.filter(l => l.kind === 'cat').map(l => Math.round(l.share * 100))).toEqual([60, 30, 10])
})

test('las líneas de un agente suman su tiempo: cada categoría en su línea y el resto a overhead', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 80_000, 5)
  addPhase(main, 'waiting', 10_000)
  add(main.tools, 'Read', 600, 2)
  add(main.tools, 'bash:git:git status', 400, 1)
  const cats = flatten(buildTree(s, 100_000)).filter(l => l.kind === 'cat')
  expect(cats.map(l => [l.label, top(l), l.ms])).toEqual([
    ['🧠 Thinking', '', 90_000], // espera + razonamiento + escritura: una sola línea
    ['📖 Read/search', 'Read ×2', 600],
    ['🌿 Git', 'git status ×1', 400],
    ['🔩 Overhead', '', 9_000],
  ])
  expect(cats.reduce((a, l) => a + l.ms, 0)).toBe(100_000)
})

test('se ve todo, también lo que redondea a 0 %: sin «More»', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 98_000, 5)
  add(main.tools, 'Read', 1_000, 3) // 1 %: se ve aunque sea poco
  add(main.tools, 'bash:git:git status', 400, 1) // 0,4 % → 0 %: también en su línea
  const labels = flatten(buildTree(s, 100_000)).filter(l => l.kind === 'cat').map(l => l.label)
  expect(labels).toEqual(['🧠 Thinking', '📖 Read/search', '🌿 Git', '🔩 Overhead'])
})

test('ningún icono lleva selector de variante (U+FE0F): su ancho cambia según el terminal y descuadra', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 1_000_000
  for (const p of ['waiting', 'thinking', 'writing', 'toolArgs'] as const) addPhase(main, p, 10_000, 1)
  for (const t of ['Read', 'Edit', 'WebFetch', 'AskUserQuestion', 'Skill', 'Foo']) add(main.tools, t, 10_000)
  for (const c of ['gate', 'git', 'gh', 'lint', 'format', 'types', 'tests', 'db', 'deps', 'python', 'other']) add(main.tools, `bash:${c}:x`, 10_000)
  const labels = flatten(buildTree(s, 0)).map(l => l.label)
  expect(labels.length).toBeGreaterThan(15)
  expect(labels.filter(l => l.includes('\uFE0F'))).toEqual([])
  expect(Object.values(CATEGORY_LABEL).filter(l => l.includes('\uFE0F'))).toEqual([])
})

test('esperar a un subagente pausa el cronómetro del padre y solo marca su estado', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.turnStartedAt = 0
  addPhase(main, 'thinking', 20_000, 1)
  waitFor(main, 20_000, true) // lanza un subagente y espera
  let lines = flatten(buildTree(s, 80_000))
  expect(lines[0]?.ms).toBe(20_000) // 60 s esperando no cuentan
  expect(lines[0]?.status).toBe('waiting')
  expect(statusIcon(lines[0]!)).toBe('●')
  expect(statusColor(lines[0]?.status)).toBe('warning')
  waitFor(main, 80_000, false) // el subagente acaba
  addPhase(main, 'writing', 10_000, 1)
  lines = flatten(buildTree(s, 90_000))
  expect(lines[0]?.ms).toBe(30_000)
  expect(lines[0]?.status).not.toBe('waiting')
  expect(lines.filter(l => l.kind === 'cat').map(l => [l.label, Math.round(l.share * 100)])).toEqual([['🧠 Thinking', 100]])
})

test('el estado es un punto y el color dice cuál', async () => {
  expect([statusColor('running'), statusColor('waiting'), statusColor('done'), statusColor('failed')])
    .toEqual(['success', 'warning', 'inactive', 'error'])
  const s = newStats(0)
  loopOf(s, undefined).turnStartedAt = 0
  const done = loopOf(s, 'a1', 0)
  Object.assign(done, { type: 'Explore', status: 'done', lifeMs: 5_000 })
  const agents = flatten(buildTree(s, 10_000)).filter(l => l.kind === 'agent')
  expect(agents.map(l => [statusIcon(l), l.status])).toEqual([['●', 'running'], ['●', 'done']])
})

test('escribir = generar el contenido de Edit/Write y guardarlo; los comandos siguen en thinking', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 30_000, 3)
  addPhase(main, 'toolArgs', 10_000, 2) // escribir un comando de Bash: thinking
  addPhase(main, 'fileWrite', 50_000, 4) // generar el contenido de los ficheros
  add(main.tools, 'Edit', 600, 3)
  add(main.tools, 'Write', 400, 1)
  const cats = flatten(buildTree(s, 100_000)).filter(l => l.kind === 'cat')
  expect(cats.slice(0, 2).map(l => [l.label, top(l), l.ms])).toEqual([
    ['📝 Writing', 'Edit ×3, Write ×1', 51_000],
    ['🧠 Thinking', '', 40_000],
  ])
})

test('python es su propia línea: generar el script más ejecutarlo', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 20_000, 2)
  addPhase(main, 'fileWrite', 30_000, 3)
  addPhase(main, 'pythonWrite', 40_000, 4) // generar los scripts
  add(main.tools, 'Edit', 500, 3)
  add(main.tools, 'bash:python:inline script', 2_000, 4) // ejecutarlos
  const cats = flatten(buildTree(s, 100_000)).filter(l => l.kind === 'cat')
  expect(cats.slice(0, 3).map(l => [l.label, top(l), l.ms])).toEqual([
    ['🐍 Python', 'inline script ×4', 42_000],
    ['📝 Writing', 'Edit ×3', 30_500],
    ['🧠 Thinking', '', 20_000],
  ])
})

test('esperarte a ti no cuenta: el cronómetro se pausa y se ve cuánto lleva esperando', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.turnStartedAt = 0
  addPhase(main, 'thinking', 10_000, 1)
  askFor(main, 10_000, true) // te pregunta y te vas un rato
  let root = flatten(buildTree(s, 610_000))[0]!
  expect([root.ms, root.status, root.askingMs, statusColor(root.status)]).toEqual([10_000, 'asking', 600_000, 'suggestion'])
  askFor(main, 610_000, false) // contestas
  addPhase(main, 'thinking', 5_000, 1)
  const lines = flatten(buildTree(s, 615_000))
  root = lines[0]!
  expect([root.ms, root.status, root.askingMs]).toEqual([15_000, 'running', undefined])
  expect(lines.filter(l => l.kind === 'cat').map(l => [l.label, Math.round(l.share * 100)])).toEqual([['🧠 Thinking', 100]])
})

test('herramientas en paralelo se reparten el tiempo de pared: las líneas no pasan del 100 %', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 10_000
  addPhase(main, 'thinking', 3_000, 1)
  // Dos Read y un Grep a la vez durante 3 s: 3 s de pared, no 9.
  const ids = [toolStart(main, 'Read', 1_000), toolStart(main, 'Read', 1_000), toolStart(main, 'Grep', 1_000)]
  for (const id of ids) toolEnd(main, id, 4_000)
  // Luego un Bash solo durante 1 s, y otro que empieza a mitad de un Read.
  const bash = toolStart(main, 'bash:git:git status', 4_000)
  toolEnd(main, bash, 5_000)
  const r = toolStart(main, 'Read', 5_000)
  const g = toolStart(main, 'bash:git:git log', 5_500)
  toolEnd(main, g, 6_500)
  toolEnd(main, r, 7_000)
  expect(main.tools.get('Read')).toEqual({ ms: 2_000 + 1_500, calls: 3 })
  expect(main.tools.get('Grep')).toEqual({ ms: 1_000, calls: 1 })
  expect(main.tools.get('bash:git:git log')).toEqual({ ms: 500, calls: 1 })
  const total = [...main.tools.values()].reduce((a, b) => a + b.ms, 0)
  expect(total).toBe(6_000) // de 1 s a 7 s siempre hubo alguna herramienta en marcha
  const cats = flatten(buildTree(s, 10_000)).filter(l => l.kind === 'cat')
  expect(cats.reduce((a, l) => a + l.ms, 0)).toBe(10_000)
  expect(cats.at(-1)?.label).toBe('🔩 Overhead')
  expect(cats.at(-1)?.ms).toBe(1_000)
})

test('en la cola del semáforo el cronómetro se para y se ve cuánto lleva en cola', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.turnStartedAt = 0
  addPhase(main, 'thinking', 10_000, 1)
  queueFor(main, 10_000, true)
  let root = flatten(buildTree(s, 70_000))[0]!
  expect([root.ms, root.status, root.queuedMs, statusColor(root.status)]).toEqual([10_000, 'queued', 60_000, 'merged'])
  expect(statusColor('queued')).not.toBe(statusColor('asking'))
  // Una pregunta a la vez que la cola no resta dos veces.
  askFor(main, 20_000, true)
  askFor(main, 30_000, false)
  queueFor(main, 70_000, false)
  const id = toolStart(main, 'bash:gate:check.sh --fast', 70_000)
  toolEnd(main, id, 75_000)
  const lines = flatten(buildTree(s, 75_000))
  root = lines[0]!
  expect([root.ms, root.status, root.queuedMs]).toEqual([15_000, 'running', undefined])
  expect(lines.filter(l => l.kind === 'cat').map(l => [l.label, Math.round(l.share * 100)])).toEqual([['🧠 Thinking', 67], ['🚦 Quality gate', 33]])
})

test('el tiempo de una herramienta mientras su agente está en pausa no cuenta', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.turnStartedAt = 0
  const id = toolStart(main, 'Read', 0)
  waitFor(main, 1_000, true) // un subagente en paralelo
  waitFor(main, 9_000, false)
  toolEnd(main, id, 10_000)
  expect(main.tools.get('Read')?.ms).toBe(2_000)
  expect(flatten(buildTree(s, 10_000))[0]?.ms).toBe(2_000)
})

test('los Bash de lectura suman en la misma línea Read/search que la herramienta Read', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 50_000, 1)
  add(main.tools, 'Read', 20_000, 12)
  add(main.tools, 'bash:read:grep', 10_000, 4)
  const cats = flatten(buildTree(s, 100_000)).filter(l => l.kind === 'cat')
  expect(cats.filter(l => l.label === '📖 Read/search').map(l => [top(l), l.ms])).toEqual([['Read ×12, grep ×4', 30_000]])
})

test('los subagentes en pausa (cola, pregunta, espera) van arriba con los que trabajan', async () => {
  const s = newStats(0)
  loopOf(s, undefined).turnStartedAt = 0
  Object.assign(loopOf(s, 'done', 0), { description: 'terminado', status: 'done', lifeMs: 50_000 })
  const q = loopOf(s, 'q', 0)
  Object.assign(q, { description: 'en cola', lifeMs: 20_000 })
  queueFor(q, 0, true)
  const a = loopOf(s, 'a', 0)
  Object.assign(a, { description: 'preguntando', lifeMs: 30_000 })
  askFor(a, 0, true)
  const agents = flatten(buildTree(s, 10_000)).filter(l => l.kind === 'agent' && l.depth === 1)
  expect(agents.map(l => [l.label, l.status])).toEqual([['preguntando', 'asking'], ['en cola', 'queued'], ['terminado', 'done']])
})

test('varias esperas a ti a la vez: la pausa acaba cuando no queda ninguna', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.turnStartedAt = 0
  askFor(main, 1_000, true) // un permiso
  askFor(main, 2_000, true) // y una pregunta en paralelo
  askFor(main, 3_000, false)
  expect(flatten(buildTree(s, 5_000))[0]?.status).toBe('asking')
  askFor(main, 5_000, false)
  const root = flatten(buildTree(s, 6_000))[0]!
  expect([root.status, root.ms]).toEqual(['running', 2_000])
})
