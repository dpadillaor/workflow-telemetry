import { expect, test } from 'claude-code/testing'

import { add, addPhase, loopOf, newStats, shortModel } from '../hooks/lib/stats'
import { statusIcon } from '../hooks/lib/format'
import { buildTree, flatten } from '../hooks/lib/tree'

test('el árbol cuelga cada subagente de quien lo lanzó, con sus categorías', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 400_000
  addPhase(main, 'thinking', 240_000, 10)
  add(main.tools, 'bash:gate:check.sh --fast', 80_000, 4)
  add(main.tools, 'Agent', 300_000, 1) // ya está en el hijo: no se cuenta
  add(main.tools, 'Read', 500, 3) // < 2 %: va a «más»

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
    l.kind === 'gap' ? l.branch : `${l.branch}${l.kind === 'agent' ? `${statusIcon(l)}🤖 ` : ''}${l.label}${l.detail ? ` (${l.detail})` : ''}`,
  )
  expect(lines).toEqual([
    '🤖 main',
    '│   🧠 thinking',
    '│   🚦 quality-gate (check.sh --fast ×4)',
    '│   · 1 more (📖 read/search)',
    '│',
    '└─▶ ✓ 🤖 general-purpose (wt) · Build feature X',
    '    │   🧠 thinking',
    '    │   🧪 tests (pnpm vitest ×6)',
    '    │   ⚙️ overhead (engine between steps)',
    '    │',
    '    └─▶ ● 🤖 code-reviewer · Revisa el diff de feature…',
    '            📖 read/search (Read ×12, Grep ×3)',
    '            ⚙️ overhead (engine between steps)',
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
  expect(lines.filter(l => l.kind === 'agent').map(l => l.model)).toEqual(['opus 5.5 · high', 'haiku 5.5'])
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

test('las líneas de un agente suman su tiempo: lo pequeño va a «more» y el resto a overhead', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 80_000, 5)
  addPhase(main, 'waiting', 10_000)
  add(main.tools, 'Read', 600, 2)
  add(main.tools, 'bash:git:git status', 400, 1)
  const cats = flatten(buildTree(s, 100_000)).filter(l => l.kind === 'cat')
  expect(cats.map(l => [l.label, l.detail, l.ms])).toEqual([
    ['🧠 thinking', '', 80_000],
    ['⏳ waiting for API', '', 10_000],
    ['📖 read/search', 'Read ×2', 600],
    ['· 1 more', '🌿 git', 400],
    ['⚙️ overhead', 'engine between steps', 9_000],
  ])
  expect(cats.reduce((a, l) => a + l.ms, 0)).toBe(100_000)
})

test('se ve todo lo que sale al 1 % o más; lo que redondea a 0 % va a «more»', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 98_000, 5)
  add(main.tools, 'Read', 1_000, 3) // 1 %: se ve aunque sea poco
  add(main.tools, 'bash:git:git status', 400, 1) // 0,4 % → 0 %: a «more»
  const labels = flatten(buildTree(s, 100_000)).filter(l => l.kind === 'cat').map(l => l.label)
  expect(labels).toEqual(['🧠 thinking', '📖 read/search', '· 1 more', '⚙️ overhead'])
})
