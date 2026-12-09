import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { PhaseTracker } from '../hooks/telemetry/phases'
import type { GeneratedCall } from '../hooks/telemetry/phases'
import { addPhase, loopOf, newStats, noteGeneration, takeGeneration } from '../hooks/telemetry/stats'
import type { Phase } from '../hooks/telemetry/stats'
import { categories, takesGeneration } from '../hooks/telemetry/tree'

const ROOT = '/home/u/repos/app'
const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 80 }, view: {} },
} as const

test('el tracker dice de qué llamada es cada generación: tool_use_id, herramienta y, en un Bash, el comando', async () => {
  const closed: [Phase, number, GeneratedCall | undefined][] = []
  const t = new PhaseTracker(0, (p, ms, _calls, call) => closed.push([p, ms, call]))
  t.onChunk({ kind: 'tool', name: 'Edit', id: 'e1' }, 0)
  t.onChunk({ kind: 'input', json: '{"file_path":"a"}' }, 100)
  t.onChunk({ kind: 'tool', name: 'Bash', id: 'b1' }, 1_000)
  t.onChunk({ kind: 'input', json: '{"command":"cat > a.md <<\'EOF\'\\nhola\\nEOF"}' }, 1_100)
  t.onChunk({ kind: 'tool', name: 'Bash', id: 'p1' }, 1_500)
  t.onChunk({ kind: 'input', json: '{"command":"python3 -c \'print(1)\'"}' }, 1_600)
  t.onChunk({ kind: 'tool', name: 'Read', id: 'r1' }, 2_000)
  t.finish(2_100)
  expect(closed).toEqual([
    ['waiting', 0, undefined],
    ['fileWrite', 1_000, { id: 'e1', name: 'Edit' }],
    ['fileWrite', 500, { id: 'b1', name: 'Bash', command: "cat > a.md <<'EOF'\nhola\nEOF" }],
    // Python no: su generación sigue en «Generating script».
    ['pythonWrite', 500, undefined],
    ['toolArgs', 100, undefined],
  ])
})

test('pasar la generación a su herramienta no cambia los totales: ni por categoría ni del agente', async () => {
  const s = newStats(0)
  const l = loopOf(s, undefined)
  addPhase(l, 'fileWrite', 8_000, 1)
  noteGeneration(l, 'e1', 'Edit', 5_000)
  noteGeneration(l, 'w1', 'Write', 3_000)
  const totals = () => categories(l, 0).map(c => [c.id, c.ms])
  const leaves = () => categories(l, 0).flatMap(c => c.leaves.map(x => [x.name, x.b.ms]))
  const before = totals()
  // Antes de ejecutarse ya se ven en su línea; «Generating content» no aparece.
  expect(leaves()).toEqual([['Edit', 5_000], ['Write', 3_000]])
  expect(takeGeneration(l, 'e1', 'Edit', takesGeneration('Edit'))).toBe(5_000)
  expect(takeGeneration(l, 'w1', 'Write', takesGeneration('Write'))).toBe(3_000)
  expect(totals()).toEqual(before)
  expect(l.phases.fileWrite).toEqual({ ms: 0, calls: 0 })
  expect(leaves()).toEqual([['Edit', 5_000], ['Write', 3_000]])
  // Una sin apuntar (o ya tomada) no mueve nada.
  expect(takeGeneration(l, 'e1', 'Edit', true)).toBe(0)
})

const timers = globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }
const wait = (ms: number) => new Promise<void>(r => timers.setTimeout(r, ms))

/**
 * Un paso que genera, en este orden: Edit (~300 ms), Write (~200), un Bash que escribe (~100), Python
 * inline (~400) y otro Edit (~100). Reloj real (el del engine no se puede cambiar): tiempos en el centro
 * de su décima; el test acepta hasta 0.1 s más (ver abajo).
 */
function step(on: On) {
  on('turn.step', async function* (_, e) {
    const blocks: [string, string, string, number][] = [
      ['e1', 'Edit', '{"file_path":"a.ts","old_string":"a","new_string":"b"}', 300],
      ['w1', 'Write', '{"file_path":"b.ts","content":"x"}', 200],
      ['b1', 'Bash', '{"command":"cat > notes.md <<\'EOF\'\\nhola\\nEOF"}', 100],
      ['p1', 'Bash', '{"command":"python3 -c \'print(1)\'"}', 400],
      ['e2', 'Edit', '{"file_path":"c.ts","old_string":"a","new_string":"b"}', 100],
    ]
    yield { kind: 'text', index: 0, text: 'voy' } as never
    for (const [i, [id, name, json, ms]] of blocks.entries()) {
      yield { kind: 'tool', index: i + 1, id, name } as never
      await wait(ms)
      yield { kind: 'input', index: i + 1, json } as never
    }
    yield { kind: 'stop', stopReason: 'tool_use', usage: null } as never
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'tool_use' } as never
  })
}

test('Edit, Write y un Bash que escribe suman su generación a su línea; Python sigue aparte; una denegada se queda en Generating content', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => ({ result: {} }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('clock.after', () => ({ value: undefined }) as never)
  step(on)
  await $.turn.start({ text: 'hola', turnId: 't1' })
  for await (const _ of $.turn.step({ turnId: 't1', index: 1, model: 'claude-sonnet-5-5', messageCount: 2 })) {
    // nada
  }
  // e2 no se ejecuta (denegada): su generación se queda en «Generating content».
  await $.tool.run({ tool: 'Edit', file_path: `${ROOT}/a.ts`, old_string: 'a', new_string: 'b', tool_use_id: 'e1' } as never)
  await $.tool.run({ tool: 'Write', file_path: `${ROOT}/b.ts`, content: 'x', tool_use_id: 'w1' } as never)
  await $.tool.run({ tool: 'Bash', command: "cat > notes.md <<'EOF'\nhola\nEOF", tool_use_id: 'b1' })
  await $.tool.run({ tool: 'Bash', command: "python3 -c 'print(1)'", tool_use_id: 'p1' })
  // Hasta que acaba el turno (o empieza otro paso) no se sabe que e2 no correrá: se ve en su Edit.
  await $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer' })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:groups' })
  const seen = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  // Cada parte: nombre, llamadas, tiempo, avg y max; avg y max llevan la generación.
  const part = (name: string) => seen.slice(seen.indexOf(name), seen.indexOf(name) + 5)
  // Reloj real: la generación dura al menos su espera, pero con la máquina cargada el temporizador
  // salta tarde. Se pide la espera (redondeada a la décima) y como mucho 0.1 s más: menos sería no
  // sumar la generación; más, llevarse la de otra llamada (están separadas 0.1 s o más).
  const seconds = (s: string | undefined) => Number(/^(?:avg|max) (\d+\.\d)s$/.exec(s ?? '')?.[1] ?? NaN)
  const generated = (name: string, waitS: number) => {
    const [label, calls, time, avg, max] = part(name)
    expect([label, calls, time]).toEqual([name, '1', '0:00'])
    expect(avg?.replace('avg', 'max')).toBe(max)
    expect(seconds(avg)).toBeGreaterThanOrEqual(waitS)
    expect(seconds(avg)).toBeLessThanOrEqual(waitS + 0.1 + 1e-9)
  }
  generated('Edit', 0.3)
  generated('Write', 0.2)
  generated('cat', 0.1)
  expect(seen).toContain('Generating content')
  // Python: generar el script y ejecutarlo siguen en dos líneas; la ejecución, sin la generación.
  expect(seen).toContain('Generating script')
  // Sin la generación: lo que tarda en ejecutarse, casi nada (0.0 s, o 0.1 s con la máquina cargada).
  expect(part('inline script').slice(0, 3)).toEqual(['inline script', '1', '0:00'])
  expect(seconds(part('inline script')[3])).toBeLessThanOrEqual(0.1 + 1e-9)
})
