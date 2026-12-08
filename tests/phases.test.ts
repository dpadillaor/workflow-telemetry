import { expect, test } from 'claude-code/testing'

import { PhaseTracker } from '../hooks/telemetry/phases'
import type { Phase } from '../hooks/telemetry/stats'

/** Un tracker que apunta cada fase cerrada: [fase, ms, llamadas]. */
function track(start = 0) {
  const closed: [Phase, number, number][] = []
  const t = new PhaseTracker(start, (p, ms, calls) => closed.push([p, ms, calls]))
  return { t, closed }
}

test('espera, razonamiento y texto: cada cambio cierra la fase anterior', async () => {
  const { t, closed } = track()
  t.onChunk({ kind: 'engine' }, 1_000) // la cabecera: acaba la espera
  t.onChunk({ kind: 'thinking' }, 1_500)
  t.onChunk({ kind: 'text' }, 3_000)
  t.onChunk({ kind: 'text' }, 3_500)
  t.finish(4_000)
  expect(closed).toEqual([['waiting', 1_000, 0], ['thinking', 2_000, 1], ['writing', 1_000, 1]])
})

test('los argumentos de un Bash que ejecuta Python son escribir un script', async () => {
  const { t, closed } = track()
  t.onChunk({ kind: 'tool', name: 'Bash' }, 100)
  t.onChunk({ kind: 'input', json: '{"command":"python3 - <<\'EOF\'\\nprint(1)\\nEOF"}' }, 900)
  t.onChunk({ kind: 'tool', name: 'Bash' }, 1_000)
  t.onChunk({ kind: 'input', json: '{"command":"git status"}' }, 1_200)
  t.finish(1_500)
  expect(closed).toEqual([['waiting', 100, 0], ['pythonWrite', 900, 1], ['toolArgs', 500, 1]])
})

test('el contenido de un Edit/Write es escribir ficheros, aunque lleguen trozos de input', async () => {
  const { t, closed } = track()
  t.onChunk({ kind: 'text' }, 0)
  t.onChunk({ kind: 'tool', name: 'Edit' }, 1_000)
  t.onChunk({ kind: 'input', json: '{"file_path":"a",' }, 1_500)
  t.onChunk({ kind: 'input', json: '"new_string":"…"}' }, 2_500)
  t.onChunk({ kind: 'tool', name: 'Write' }, 3_000)
  t.onChunk({ kind: 'input', json: '{"content":"x"}' }, 3_200)
  t.finish(5_000)
  expect(closed).toEqual([['waiting', 0, 0], ['writing', 1_000, 1], ['fileWrite', 2_000, 1], ['fileWrite', 2_000, 1]])
})

test('varios bloques de herramienta seguidos se cuentan por separado; finish cierra el último', async () => {
  const { t, closed } = track(10)
  t.onChunk({ kind: 'tool', name: 'Read' }, 20)
  t.onChunk({ kind: 'input', json: '{}' }, 30)
  t.onChunk({ kind: 'tool', name: 'Grep' }, 50)
  t.finish(80)
  expect(closed).toEqual([['waiting', 10, 0], ['toolArgs', 30, 1], ['toolArgs', 30, 1]])
})
