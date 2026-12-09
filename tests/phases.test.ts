import { expect, test } from 'claude-code/testing'

import { PhaseTracker, isPythonArgs, isWriteArgs } from '../hooks/telemetry/phases'
import type { Phase } from '../hooks/telemetry/stats'
import { categoryRules } from '../hooks/telemetry/categories'
import { classifyBash } from '../hooks/telemetry/classify'
import { SPEC_STUDIO } from './spec-studio'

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

test('un trozo `engine` fuera de la espera no cambia de fase', async () => {
  const { t, closed } = track()
  t.onChunk({ kind: 'text' }, 0)
  t.onChunk({ kind: 'engine' }, 500)
  t.finish(1_000)
  expect(closed).toEqual([['waiting', 0, 0], ['writing', 1_000, 1]])
})

test('tras escribir un fichero, el razonamiento vuelve a ser thinking', async () => {
  const { t, closed } = track()
  t.onChunk({ kind: 'tool', name: 'Edit' }, 0)
  t.onChunk({ kind: 'input', json: '{"file_path":"a"}' }, 100)
  t.onChunk({ kind: 'thinking' }, 600)
  t.finish(1_000)
  expect(closed).toEqual([['waiting', 0, 0], ['fileWrite', 600, 1], ['thinking', 400, 1]])
})

test('con el JSON de un Bash a medias, se reconoce Python por el texto', async () => {
  expect(isPythonArgs('{"command":"python3 -c \'print(1)')).toBe(true)
  expect(isPythonArgs('{"command":"git sta')).toBe(false)
  const { t, closed } = track()
  t.onChunk({ kind: 'tool', name: 'Bash' }, 0)
  t.onChunk({ kind: 'input', json: '{"command":"python3 - <<' }, 100)
  t.finish(500) // el stream se cortó: el JSON nunca cerró
  expect(closed).toEqual([['waiting', 0, 0], ['pythonWrite', 500, 1]])
})

test('los argumentos de un Bash que escribe ficheros son escribir (fileWrite); Python gana', async () => {
  const { t, closed } = track()
  t.onChunk({ kind: 'tool', name: 'Bash' }, 0)
  t.onChunk({ kind: 'input', json: '{"command":"cat > a.md <<\'EOF\'\\nhola\\nEOF"}' }, 500)
  t.onChunk({ kind: 'tool', name: 'Bash' }, 1_000)
  t.onChunk({ kind: 'input', json: '{"command":"python3 gen.py > out.txt"}' }, 1_100)
  t.onChunk({ kind: 'tool', name: 'Bash' }, 2_000)
  t.onChunk({ kind: 'input', json: '{"command":"ls 2>&1 > /dev/null"}' }, 2_100)
  t.finish(3_000)
  expect(closed).toEqual([['waiting', 0, 0], ['fileWrite', 1_000, 1], ['pythonWrite', 1_000, 1], ['toolArgs', 1_000, 1]])
})

test('con el JSON a medias, escribir se reconoce por el texto', async () => {
  // Un `>` suelto no basta en directo (al cerrar decide el comando entero).
  expect(isWriteArgs('{"command":"cat > f <<')).toBe(false)
  expect(isWriteArgs('{"command":"rm -rf di')).toBe(true)
  expect(isWriteArgs('{"command":"ls 2>&1 | gre')).toBe(false)
  expect(isWriteArgs('{"command":"grep x f > /dev/null && ech')).toBe(false)
  expect(isWriteArgs('{"command":"python3 - > out <<')).toBe(false)
})

test('en directo, escribir solo por un comando que siempre escribe al inicio de un segmento', async () => {
  expect(isWriteArgs('{"command":"cd x && mkdir -p a')).toBe(true)
  expect(isWriteArgs('{"command":"cat f | tee ou')).toBe(true)
  expect(isWriteArgs('{"command":"sed -i \'s/a/')).toBe(true)
  expect(isWriteArgs('{"command":"pnpm test > out.t')).toBe(false)
  expect(isWriteArgs('{"command":"echo \\"a > b')).toBe(false)
  expect(isWriteArgs('{"command":"pnpm install > /dev/nu')).toBe(false)
  // Lo que ya se ve tiene su línea: deps gana a rm, como al cerrar.
  expect(isWriteArgs('{"command":"rm -rf x && pnpm install')).toBe(false)
  expect(isWriteArgs('{"command":"echo rm -rf')).toBe(false)
})

test('los argumentos de un Bash usan las reglas del proyecto: un gate que vuelca a un log no es escribir', async () => {
  const json = JSON.stringify({ command: './scripts/check.sh > log.txt 2>&1' })
  // Sin el fichero del proyecto, check.sh es un comando sin categoría: el `>` no lo hace escritura
  // (lo que cuesta es el comando, no volcar su salida)…
  expect(isWriteArgs(json)).toBe(false)
  expect(classifyBash('./scripts/check.sh > log.txt 2>&1').category).toBe('other')
  // …con él, es el gate: generarlo es pensar, como el resto de argumentos.
  expect(isWriteArgs(json, categoryRules(SPEC_STUDIO.categories))).toBe(false)
  expect(classifyBash('./scripts/check.sh > log.txt 2>&1', categoryRules(SPEC_STUDIO.categories)).category).toBe('gate')
  // Lo barato que vuelca sí escribe.
  expect(isWriteArgs(JSON.stringify({ command: 'uptime > log.txt' }))).toBe(true)
})
