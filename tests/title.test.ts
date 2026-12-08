import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

const ROOT = '/home/u/repos/app'
const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

/** Una conversación de mentira y cuántas lecturas se le hacen. */
function transcriptOn(on: On, text: string) {
  const n = { reads: 0 }
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('session.info', () => ({ value: { transcriptPath: '/t/s1.jsonl' } }) as never)
  on('fs.stat', () => ({ value: { size: text.length } }) as never)
  on('fs.read', (_, e) => {
    n.reads++
    const offset = e.offset ?? 0
    return { value: text.slice(offset, offset + (e.length ?? text.length)) } as never
  })
  return n
}

async function mainName($: Engine): Promise<string | undefined> {
  for (let i = 0; i < 50; i++) await Promise.resolve()
  const ui = await $.ui.mount(PANE)
  const t = await ui.find({ type: 'Text', text: /Viejo|Nuevo|Renombrado|^main$/ })
  await ui.unmount()
  return t?.text
}

const FILLER = `${'{"type":"user","message":"x"}\n'.repeat(10_000)}` // ~300 KB

test('el título cerca del final se lee de una vez (64 KiB); el /rename gana en ese trozo', async ($, on) => {
  const n = transcriptOn(on, `${FILLER}{"type":"ai-title","aiTitle":"Nuevo"}\n{"type":"custom-title","customTitle":"Renombrado"}\n{"type":"ai-title","aiTitle":"Nuevo"}\n`)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(await mainName($)).toBe('Renombrado')
  expect(n.reads).toBe(1)
})

test('si el corte del primer trozo cae entre el /rename y el título automático, gana el /rename', async ($, on) => {
  const custom = '{"type":"custom-title","customTitle":"Renombrado"}\n'
  const ai = '{"type":"ai-title","aiTitle":"Nuevo"}\n'
  // Relleno sin títulos para que los últimos 64 KiB empiecen justo en la línea de aiTitle.
  const pad = 'x'.repeat(64 * 1024 - ai.length - 1) + '\n'
  transcriptOn(on, `${FILLER}${custom}${ai}${pad}`)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(await mainName($)).toBe('Renombrado')
})

test('sin título al final, se sigue hacia atrás hasta encontrarlo', async ($, on) => {
  const n = transcriptOn(on, `{"type":"ai-title","aiTitle":"Viejo"}\n${FILLER}`)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(await mainName($)).toBe('Viejo')
  expect(n.reads).toBe(2)
})
