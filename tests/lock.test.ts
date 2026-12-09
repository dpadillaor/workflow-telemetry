import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { SPEC_STUDIO_JSON, SPEC_STUDIO_STAT, projectFileOf } from './spec-studio'

const ROOT = '/home/u/repos/app'
const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

async function paneText($: Engine, re: RegExp): Promise<string | undefined> {
  for (let i = 0; i < 50; i++) await Promise.resolve()
  const ui = await $.ui.mount(PANE)
  const t = await ui.find({ type: 'Text', text: re })
  await ui.unmount()
  return t?.text
}

test('en la cola del semáforo el agente sale «queued» y ese tiempo no cuenta', async ($, on) => {
  const clock = mock.clock(on)
  let writes = 0
  on('session.root', () => ({ value: ROOT }))
  // El lock está cogido por otra sesión la primera vez; a la segunda, libre.
  on('fs.write', () => ({ value: writes++ === 0 ? { isSet: false, version: 3 } : { isSet: true, version: 4 } }) as never)
  // `pnpm verify` toma lock por el fichero de proyecto de spec-studio; el resto es el fichero del lock.
  on('fs.stat', (_, e) => ({ value: e.path === projectFileOf(ROOT) ? SPEC_STUDIO_STAT : { kind: 'file', size: 1, mtimeMs: Date.now(), isLink: false, version: 3 } }) as never)
  on('fs.read', (_, e) => ({ value: e.path === projectFileOf(ROOT) ? SPEC_STUDIO_JSON : JSON.stringify({ owner: 'otra sesión · pnpm verify' }) }) as never)
  on('fs.remove', () => ({ value: { isDeleted: true, version: 4 } }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', () => ({ result: {} }))

  await $.turn.start({ text: 'hola', turnId: 't1' })
  const running = $.tool.run({ tool: 'Bash', command: 'pnpm verify', tool_use_id: 'u1' })
  await clock.settle()
  expect(await paneText($, /Queued \(lock\) \d/)).toBeDefined()

  // 1,6 s de reloj en la cola: no cuentan en la vida de main.
  const timers = globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }
  await new Promise<void>(r => timers.setTimeout(r, 1_600))
  await clock.advance(500)
  await running
  expect(writes).toBe(2)
  expect(await paneText($, /Queued \(lock\) \d/)).toBeUndefined()
  expect(await paneText($, /^\d+:\d\d$/)).toBe('0:00')

  // En Calls, su duración tampoco lleva la cola: décimas, no 1.6s.
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'tab:calls' })
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  const row = all.slice(all.indexOf('pnpm verify'))
  expect(row[1]).toMatch(/^0\.[0-2]s$/)
})

test('el lock deps también tras `while !`, `if … then`, `/usr/bin/time -o f` y `env -i`, y se libera al acabar', async ($, on) => {
  const taken: string[] = []
  const freed: string[] = []
  on('session.root', () => ({ value: ROOT }))
  on('fs.write', (_, e) => {
    taken.push((e as { path: string }).path)
    return { value: { isSet: true, version: 1 } } as never
  })
  on('fs.stat', (_, e) => ({ value: e.path === projectFileOf(ROOT) ? SPEC_STUDIO_STAT : { kind: 'file', size: 1, mtimeMs: Date.now(), isLink: false, version: 1 } }) as never)
  on('fs.read', (_, e) => ({ value: e.path === projectFileOf(ROOT) ? SPEC_STUDIO_JSON : '{}' }) as never)
  on('fs.remove', (_, e) => {
    freed.push((e as { path: string }).path)
    return { value: { isDeleted: true, version: 2 } }
  })
  on('ui.toast', () => ({ value: undefined }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', () => ({ result: {} }))
  await $.turn.start({ text: 'hola', turnId: 't1' })
  const commands = [
    'while ! pnpm install; do sleep 1; done',
    'if pnpm install; then echo ok; fi',
    '/usr/bin/time -o f pnpm install',
    'env -i VAR=x pnpm install',
  ]
  for (const [i, command] of commands.entries()) {
    taken.length = 0
    freed.length = 0
    await $.tool.run({ tool: 'Bash', command, tool_use_id: `u${i}` })
    const deps = taken.filter(p => p.endsWith('-deps.lock'))
    expect({ command, took: deps.length }).toEqual({ command, took: 1 })
    expect({ command, freed: freed.filter(p => p === deps[0]).length }).toEqual({ command, freed: 1 })
  }
  // Sin un comando que instale, ningún lock.
  taken.length = 0
  await $.tool.run({ tool: 'Bash', command: 'while true; do sleep 1; done', tool_use_id: 'n1' })
  expect(taken.filter(p => p.endsWith('.lock'))).toEqual([])
})
