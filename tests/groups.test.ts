import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { classifyBash } from '../hooks/telemetry/classify'
import { loopOf, newStats, noteCall, toolEnd, toolStart } from '../hooks/telemetry/stats'
import { buildGroupsView } from '../hooks/telemetry/tree'
import { lockGroupOf, lockGroups } from '../hooks/lock/groups'
import { COMMAND_HEAD_MAX, commandHead } from '../hooks/shell/parse'
import { GROUP_TIME_W, STAT_W, averageMs } from '../hooks/ui/groups'
import { compactClock, fitRows, shortDuration, textWidth } from '../hooks/ui/format'

const ROOT = '/home/u/repos/app'
const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 6 }, view: {} },
} as const
const timers = globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }
const wait = (ms: number) => new Promise<void>(r => timers.setTimeout(r, ms))

test('avg con llamadas en paralelo: 3 Read de 3 s a la vez son avg 3.0s, no el tiempo repartido', async () => {
  const s = newStats(0)
  const main = loopOf(s, undefined)
  main.lifeMs = 3_000
  const ids = [0, 1, 2].map(() => toolStart(main, 'Read', 0))
  for (const id of ids) {
    toolEnd(main, id, 3_000)
    noteCall(main.tools, 'Read', 3_000)
  }
  const read = buildGroupsView(s, 3_000).groups.flatMap(g => g.parts).find(p => p.name === 'Read')!
  expect(read).toEqual({ name: 'Read', ms: 3_000, calls: 3, maxMs: 3_000, wallMs: 9_000 })
  expect(shortDuration(averageMs(read, 3))).toBe('3.0s')
})

test('de una hora en adelante, avg/max y el tiempo de las partes van sin segundos y caben con un hueco', async () => {
  const hour = 3_723_000
  expect(compactClock(hour)).toBe('1h02')
  expect(compactClock(65_000)).toBe('1:05')
  expect(shortDuration(hour)).toBe('1h02')
  for (const ms of [hour, 99 * 3_600_000]) {
    expect(textWidth(`avg ${shortDuration(ms)}`)).toBeLessThan(STAT_W)
    expect(textWidth(compactClock(ms))).toBeLessThan(GROUP_TIME_W)
  }
})

test('fitRows: si no caben todas, la última fila es «… N more»', async () => {
  expect(fitRows(3, 5)).toEqual({ shown: 3, more: 0 })
  expect(fitRows(5, 5)).toEqual({ shown: 5, more: 0 })
  expect(fitRows(6, 5)).toEqual({ shown: 4, more: 2 })
  expect(fitRows(6, undefined)).toEqual({ shown: 6, more: 0 })
})

const usage = (output: number) => ({ input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output, model: 'claude-sonnet-5-5' })

function steps(on: On) {
  on('turn.step', async function* (_, e) {
    await wait(5)
    yield { kind: 'text', index: 0, text: 'hola' } as never
    yield { kind: 'stop', stopReason: 'end_turn', usage: usage(900) } as never
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [], stopReason: 'end_turn', usage: usage(900) } as never
  })
}

test('Groups sin sitio: todas las filas (el panel hace scroll), sin «… N more», y la línea ↓ al final', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => {
    await wait(5)
    return { result: {} }
  })
  steps(on)
  await $.turn.start({ text: 'hola', turnId: 't1' })
  for await (const _ of $.turn.step({ turnId: 't1', index: 1, model: 'claude-sonnet-5-5', messageCount: 2 })) {
    // nada
  }
  for (const [i, command] of ['git status', 'grep -rn x src', 'pnpm vitest', 'ls'].entries()) await $.tool.run({ tool: 'Bash', command, tool_use_id: `u${i}` })
  await $.tool.run({ tool: 'Read', file_path: `${ROOT}/a.ts`, tool_use_id: 'r' })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:groups' })
  const seen = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  expect(seen.filter(x => /^… \d+ more$/.test(x))).toHaveLength(0)
  // Con 6 filas de alto no cabrían: aun así están las cuatro de Bash y la de Read.
  for (const name of ['Git', 'Read/search', 'Tests']) expect(seen.some(x => x.includes(name))).toBe(true)
  expect(seen.filter(x => x === 'ls' || x.startsWith('Read')).length).toBeGreaterThan(0)
  expect(seen.at(-1)).toBe('↓ 900')
})

test('Calls sin sitio: «… N more» en la última fila', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', async () => ({ result: {} }))
  await $.turn.start({ text: 'hola', turnId: 't1' })
  for (let i = 0; i < 9; i++) await $.tool.run({ tool: 'Bash', command: `echo ${i}`, tool_use_id: `u${i}` })
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:calls' })
  const seen = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  // bodyRows 6: margen y pestañas, 3 llamadas y «… 6 more» (solo main: sin selector de agente).
  expect(seen.filter(x => x.startsWith('echo'))).toEqual(['echo 8', 'echo 7', 'echo 6'])
  expect(seen.at(-1)).toBe('… 6 more')
})

test('clasificar y buscar el lock solo leen el principio: 8.000 tuberías cuestan lo que sus primeros 8k, sin perder categoría ni lock', async () => {
  const pipes = `pnpm install && ${Array.from({ length: 8_000 }, (_, i) => `echo ${i}`).join(' | ')}`
  const head = commandHead(pipes)
  expect(pipes.length).toBeGreaterThan(COMMAND_HEAD_MAX * 9)
  expect(head.length).toBeLessThanOrEqual(COMMAND_HEAD_MAX)
  // Con las reglas ya compiladas, como en una sesión; la mejor de tres, para no medir el ruido.
  const best = (command: string) =>
    Math.min(...[0, 1, 2].map(() => {
      const t0 = performance.now()
      classifyBash(command)
      lockGroupOf(command, lockGroups())
      return performance.now() - t0
    }))
  best('ls')
  expect(best(pipes)).toBeLessThan(best(head) * 3 + 5)
  expect(classifyBash(pipes).category).toBe(classifyBash('pnpm install').category)
  expect(lockGroupOf(pipes, lockGroups())).toBe('deps')
  // Lo que empieza tras el corte no se ve: documentado en commandHead.
  expect(lockGroupOf(`${'echo x; '.repeat(2_000)}pnpm install`, lockGroups())).toBeUndefined()
})

test('un heredoc que el corte deja abierto se quita: su cuerpo no son comandos', async () => {
  const body = 'rm -rf x\n'.repeat(1_000)
  // Cerrado aunque pase del corte: se quita entero y lo que sigue se lee.
  expect(commandHead(`cat > a.txt <<'EOF'\n${body}EOF\ngit status`)).toBe("cat > a.txt <<'EOF'\ngit status")
  // Sin cerrar dentro del corte (el comando sigue más allá): su cuerpo no son comandos.
  const head = commandHead(`cat > a.txt <<'EOF'\n${body}${body}`)
  expect(head).toBe("cat > a.txt <<'EOF'")
  // Uno cerrado antes del corte se quita como siempre y lo que sigue se lee.
  const closed = commandHead(`cat > a <<EOF\nhola\nEOF\ngit status\n${'echo y\n'.repeat(2_000)}`)
  expect(closed.startsWith('cat > a <<EOF\ngit status\necho y')).toBe(true)
})

test('lo que va detrás de un heredoc largo no se pierde en el corte: conserva su categoría y su lock', async () => {
  const body = 'x'.repeat(13_000)
  const install = `cat > big.txt <<'EOF'\n${body}\nEOF\npnpm install`
  expect(lockGroupOf(install, lockGroups())).toBe('deps')
  const test = `cat > big.txt <<'EOF'\n${body}\nEOF\npnpm test`
  expect(classifyBash(test).category).toBe('tests')
  expect(commandHead(test).length).toBeLessThanOrEqual(COMMAND_HEAD_MAX)
})
