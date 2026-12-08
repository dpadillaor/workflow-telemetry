import { expect, test } from 'claude-code/testing'

import { addPhase, loopOf, newStats } from '../hooks/telemetry/stats'
import { buildTree, flatten } from '../hooks/telemetry/tree'
import { toggleMark, toggled, visibleLines } from '../hooks/ui/collapse'

/** main con dos hijos (a1, que a su vez lanzó a2; y b1), cada uno con su línea de Thinking. */
function lines() {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 100_000
  addPhase(main, 'thinking', 100_000, 1)
  for (const [id, parentId, ms] of [['a1', undefined, 50_000], ['a2', 'a1', 20_000], ['b1', undefined, 10_000]] as const) {
    const l = loopOf(s, id, 0)
    Object.assign(l, { description: id, parentId, status: 'done', lifeMs: ms })
    addPhase(l, 'thinking', ms, 1)
  }
  return flatten(buildTree(s, 100_000))
}

const shown = (ls: ReturnType<typeof lines>) =>
  ls.map(l => (l.kind === 'gap' ? `${l.branch}` : `${l.branch}${l.kind === 'agent' ? `[${l.id}] ` : ''}${l.label}`))

test('todo desplegado por defecto: nada se esconde', async () => {
  const all = lines()
  expect(visibleLines(all, new Set())).toEqual(all)
  expect(all.filter(l => l.kind === 'agent').map(l => l.id)).toEqual(['main', 'a1', 'a2', 'b1'])
})

test('un agente plegado deja solo su línea; sus hermanos siguen con su hueco', async () => {
  expect(shown(visibleLines(lines(), new Set(['a1'])))).toEqual([
    '[main] main',
    '│   🧠 Thinking',
    '│',
    '├─▶ [a1] a1',
    '│',
    '└─▶ [b1] b1',
    '        🧠 Thinking',
  ])
  expect(shown(visibleLines(lines(), new Set(['main'])))).toEqual(['[main] main'])
  // Plegar un nieto no toca a su padre ni a los demás.
  expect(shown(visibleLines(lines(), new Set(['a2']))).filter(x => x.includes('Thinking'))).toHaveLength(3)
})

test('plegar y desplegar: la flecha y la lista de ids', async () => {
  expect([toggleMark(false), toggleMark(true)]).toEqual(['▾', '▸'])
  expect(toggled([], 'a1')).toEqual(['a1'])
  expect(toggled(['a1', 'b1'], 'a1')).toEqual(['b1'])
})
