import { expect, test } from 'claude-code/testing'

import { add, addPhase, loopOf, newStats, shortModel } from '../hooks/lib/stats'
import { buildTree, flatten } from '../hooks/lib/tree'

test('el árbol cuelga cada subagente de quien lo lanzó, con sus categorías', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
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

  const lines = flatten(buildTree(s, 750_000)).map(l => `${l.branch}${l.label}${l.detail ? ` (${l.detail})` : ''}`)
  expect(lines).toEqual([
    'main',
    '├─ 🧠 pensar',
    '├─ 🚦 quality-gate (check.sh --fast ×4)',
    '└─ general-purpose (wt) · Build feature X',
    '   ├─ 🧠 pensar',
    '   ├─ 🧪 tests (pnpm vitest ×6)',
    '   └─ code-reviewer · Revisa el diff de feature…',
    '      └─ 📖 leer/buscar (Read ×12, Grep ×3)',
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
  expect(lines.map(l => l.model)).toEqual(['opus 5.5 · high', 'haiku 5.5'])
})
