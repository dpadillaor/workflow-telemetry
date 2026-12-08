import { expect, test } from 'claude-code/testing'

import { PhaseTracker } from '../hooks/telemetry/phases'
import { addPhase, closeOpenPhase, isLive, loopOf, newStats, phasesAt, toolEnd, toolStart, waitFor } from '../hooks/telemetry/stats'
import type { OpenPhase } from '../hooks/telemetry/stats'
import { buildTree, flatten } from '../hooks/telemetry/tree'

/** Las categorías de cada agente: [agente, etiqueta, ms]. */
function cats(s: ReturnType<typeof newStats>, now: number): [string, string, number][] {
  let agent = ''
  const out: [string, string, number][] = []
  for (const l of flatten(buildTree(s, now))) {
    if (l.kind === 'agent') agent = l.label
    if (l.kind === 'cat') out.push([agent, l.label, Math.round(l.ms)])
  }
  return out
}

test('lo que está en curso (una fase abierta, una herramienta en vuelo) cuenta ya: Overhead no crece y luego no salta', async () => {
  const s = newStats(0)
  // main lleva 30 s pensando, en una fase aún abierta.
  const main = loopOf(s, undefined)
  main.turnStartedAt = 0
  main.openPhase = { phase: 'thinking', since: 0 }
  // Un subagente lleva 20 s con unos tests en marcha.
  const sub = loopOf(s, 'a1', 0)
  Object.assign(sub, { description: 'tests', status: 'running', turnStartedAt: 10_000 })
  const id = toolStart(sub, 'bash:tests:pnpm vitest', 10_000)
  expect(isLive(s)).toBe(true)

  const live = cats(s, 30_000)
  expect(live).toEqual([['main', '🧠 Thinking', 30_000], ['tests', '🧪 Tests', 20_000]])
  expect(live.some(([, label]) => label === '🔩 Overhead')).toBe(false)

  // Se cierran a la misma hora: los números no cambian.
  addPhase(main, 'thinking', 30_000, 1)
  main.openPhase = undefined
  toolEnd(sub, id, 30_000)
  expect(cats(s, 30_000)).toEqual(live)
})

test('el tramo en vuelo no cuenta mientras el agente está en pausa', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.turnStartedAt = 0
  toolStart(main, 'Read', 0)
  waitFor(main, 5_000, true) // espera a un subagente desde los 5 s
  expect(cats(s, 60_000).find(([, label]) => label === '📖 Read/search')?.[2]).toBe(5_000)
})

test('el tracker dice qué fase está abierta, la corrige a Python en cuanto se ve y la cierra al acabar', async () => {
  const open: (OpenPhase | undefined)[] = []
  const t = new PhaseTracker(0, () => undefined, o => open.push(o))
  t.onChunk({ kind: 'thinking' }, 100)
  t.onChunk({ kind: 'tool', name: 'Bash' }, 200)
  t.onChunk({ kind: 'input', json: '{"command":"python3 - <<' }, 300)
  t.finish(400)
  expect(open).toEqual([
    { phase: 'waiting', since: 0 },
    { phase: 'thinking', since: 100 },
    { phase: 'toolArgs', since: 200 },
    { phase: 'pythonWrite', since: 200 },
    undefined,
  ])
})

test('si el turno acaba con la fase aún abierta (paso abandonado), se suma una vez y deja de crecer', async () => {
  const s = newStats(0)
  const l = loopOf(s, undefined, 0)
  l.openPhase = { phase: 'thinking', since: 0 }
  closeOpenPhase(l, 10_000)
  expect(l.phases.thinking.ms).toBe(10_000)
  // Ya no crece ni mantiene vivo el panel.
  expect(phasesAt(l, 60_000).thinking.ms).toBe(10_000)
  expect(isLive(s)).toBe(false)
  // Un segundo cierre no suma otra vez.
  closeOpenPhase(l, 20_000)
  expect(l.phases.thinking.ms).toBe(10_000)
})
