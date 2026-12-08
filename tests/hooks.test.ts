import type { On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { SPEC_STUDIO_JSON, SPEC_STUDIO_STAT, projectFileOf } from './spec-studio'

const ROOT = '/home/u/repos/app'
const run = (args: string) => ({
  command: 'timings',
  args,
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 120 },
}) as const

test('tool.check: un ask en tooling/ pasa a allow; un deny se respeta', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  // Sin enlaces: cada ruta resuelve a sí misma, salvo un enlace en tooling/ que apunta fuera.
  on('fs.stat', (_, e) => {
    const path = String((e as { path: string }).path)
    if (path.startsWith(`${ROOT}/tooling/roto`)) throw new Error('ENOENT')
    const link = `${ROOT}/tooling/link`
    const realPath = path.startsWith(link) ? `/etc${path.slice(link.length)}` : path
    return { value: { kind: 'file', size: 1, mtimeMs: 0, isLink: false, realPath } }
  })
  // tooling/roto es un enlace roto: no resuelve, pero está en la carpeta.
  on('fs.list', () => ({ value: [{ name: 'roto', kind: 'other', size: 0, mtimeMs: 0, isLink: true }] }))
  let verdict: 'ask' | 'deny' = 'ask'
  on('tool.check', () => ({ decision: verdict }))

  const inTooling = { tool: 'Edit', input: { file_path: `${ROOT}/tooling/a.ts`, old_string: 'a', new_string: 'b' } }
  expect((await $.tool.check(inTooling)).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'Edit', input: { file_path: `${ROOT}/src/a.ts`, old_string: 'a', new_string: 'b' } })).decision).toBe('ask')
  expect((await $.tool.check({ tool: 'Bash', input: { command: 'git worktree remove --force .claude/worktrees/x' } })).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'Edit', input: { file_path: `${ROOT}/tooling/link/passwd`, old_string: 'a', new_string: 'b' } })).decision).toBe('ask')
  expect((await $.tool.check({ tool: 'Write', input: { file_path: `${ROOT}/tooling/roto`, content: 'x' } })).decision).toBe('ask')
  expect((await $.tool.check({ tool: 'Write', input: { file_path: `${ROOT}/tooling/nuevo.ts`, content: 'x' } })).decision).toBe('allow')

  verdict = 'deny'
  expect((await $.tool.check(inTooling)).decision).toBe('deny')
})

const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('main se llama como la sesión: el último /rename gana al título automático', async ($, on) => {
  let transcript = [
    '{"type":"ai-title","aiTitle":"Plugin de telemetría"}',
    '{"type":"user","message":"hola"}',
    '{"type":"custom-title","customTitle":"Orquestador \\"v2\\""}',
    '{"type":"ai-title","aiTitle":"Plugin de telemetría"}',
  ].join('\n')
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', () => ({ value: undefined }))
  on('clock.sleep', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('session.info', () => ({ value: { transcriptPath: '/t/s1.jsonl' } }) as never)
  on('fs.stat', () => ({ value: { size: transcript.length } }) as never)
  on('fs.read', (_, e) => ({ value: transcript.slice(e.offset ?? 0) }) as never)
  // La lectura del título va en segundo plano: dejar que acabe.
  const settle = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }
  on('command.run', { command: 'rename' }, () => ({ text: 'renamed' }))

  const mainName = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const t = await ui.find({ type: 'Text', text: /Orquestador|Plugin|^main$/ })
    await ui.unmount()
    return t?.text
  }

  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await settle()
  expect(await mainName()).toBe('Orquestador "v2"')

  transcript += '\n{"type":"custom-title","customTitle":"Orquestador 3"}'
  await $.command.run({ ...run('Orquestador 3'), command: 'rename' })
  await settle()
  expect(await mainName()).toBe('Orquestador 3')
})

test('el panel se dibuja en terminal y desktop; un /clear lo pone a cero', async ($, on) => {
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: ROOT }))
  on('fs.write', () => ({ value: { isSet: true, version: 1 } }))
  on('fs.remove', () => ({ value: { isDeleted: true, version: 1 } }))
  on('tool.call', () => ({ result: {} }))
  on('tool.run', () => ({ result: {} }))
  on('clock.every', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))

  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'pnpm vitest run' })
  await $.tool.call({ tool: 'Bash', command: 'scripts/check.sh --fast' })
  expect((await $.command.run(run(''))).text).toContain('Timings pane open')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^main$/ }))?.text).toBe('main')
    expect((await ui.find({ type: 'Text', text: /^🤖$/ }))?.text).toBe('🤖')
    expect((await ui.find({ type: 'Text', text: /^0:00$/ }))?.text).toBe('0:00')
    expect(await ui.find({ type: 'Text', text: /█/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /active|wall|^time$/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /permissions auto-approved/ })).toBeUndefined()
    await ui.unmount()
  }

  const before = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await before.find({ type: 'Text', text: /Tests/ })).toBeDefined()
  await before.unmount()

  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  const after = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await after.find({ type: 'Text', text: /Tests/ })).toBeUndefined()
  expect((await after.find({ type: 'Text', text: /^main$/ }))?.text).toBe('main')
  await after.unmount()
})

test('main toma el título que Claude Code pone tras el primer prompt, y otra vez tras un /clear', async ($, on) => {
  let transcript = '{"type":"user","message":"hola"}'
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('clock.every', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('session.info', () => ({ value: { transcriptPath: '/t/s1.jsonl' } }) as never)
  on('fs.stat', () => ({ value: { size: transcript.length } }) as never)
  on('fs.read', (_, e) => ({ value: transcript.slice(e.offset ?? 0) }) as never)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const settle = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }
  const turn = () => $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })
  const mainName = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const t = await ui.find({ type: 'Text', text: /Arreglar|Segundo|^main$/ })
    await ui.unmount()
    return t?.text
  }

  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await settle()
  expect(await mainName()).toBe('main')
  transcript += '\n{"type":"ai-title","aiTitle":"Arreglar el panel"}'
  await turn()
  await settle()
  expect(await mainName()).toBe('Arreglar el panel')

  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  transcript = '{"type":"user","message":"otra"}\n{"type":"ai-title","aiTitle":"Segundo tema"}'
  await turn()
  await settle()
  expect(await mainName()).toBe('Segundo tema')
})

test('un diálogo de permiso para el cronómetro: se ve «Waiting for you» hasta que la herramienta corre', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('tool.check', () => ({ decision: 'ask' }))
  on('tool.run', () => ({ result: {} }))
  const settle = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }
  const waiting = async () => {
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    const t = await ui.find({ type: 'Text', text: /Waiting for you \d/ })
    await ui.unmount()
    return t?.text
  }
  let during: string | undefined
  on('classic.PermissionRequest', async () => {
    await settle()
    during = await waiting()
    return { decision: { behavior: 'allow' } }
  })

  await $.tool.call({ tool: 'Bash', command: 'ls' })
  await settle()
  expect(during).toMatch(/Waiting for you 0:00/)
  expect(await waiting()).toBeUndefined()
})

test('un subagente es worktree por su carpeta de trabajo, no por los ficheros que lee', async ($, on) => {
  let agents = [{ id: 'a1', cwd: ROOT, status: 'running', type: 'Explore', description: 'leer' }]
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: agents }) as never)
  on('tool.check', () => ({ decision: 'allow' }))
  on('tool.run', () => ({ result: {} }))
  const owner = lockOwnerRig(on, $)
  const kind = async () => {
    await $.command.run(run(''))
    return owner('a1')
  }

  await $.tool.call({ tool: 'Read', file_path: `${ROOT}/.claude/worktrees/x/a.ts`, agentId: 'a1' })
  await $.tool.call({ tool: 'Write', file_path: `${ROOT}/notes.md`, content: 'see /.claude/worktrees/', agentId: 'a1' })
  expect(await kind()).toBe('leer (Explore) · pnpm verify')
  agents = [{ ...agents[0]!, cwd: `${ROOT}/.claude/worktrees/x` }]
  expect(await kind()).toBe('leer (Explore · wt) · pnpm verify')
})

/**
 * El panel ya no pinta el tipo de un agente: «· wt» se ve en el dueño de un lock, que lleva
 * nombre y tipo (labelOf). Devuelve una función que lanza un `pnpm verify` del agente y lee
 * el dueño que escribió en el fichero del lock.
 */
function lockOwnerRig(on: On, $: Engine) {
  let written = ''
  on('session.root', () => ({ value: ROOT }))
  // `pnpm verify` toma lock por el fichero de proyecto de spec-studio.
  on('fs.stat', (_, e) => {
    if (e.path !== projectFileOf(ROOT)) throw new Error('ENOENT')
    return { value: SPEC_STUDIO_STAT }
  })
  on('fs.read', () => ({ value: SPEC_STUDIO_JSON }))
  on('fs.write', (_, e) => {
    written = e.text
    return { value: { isSet: true, version: 1 } }
  })
  on('fs.remove', () => ({ value: { isDeleted: true, version: 1 } }))
  return async (agentId: string) => {
    await $.tool.call({ tool: 'Bash', command: 'pnpm verify', agentId })
    return (JSON.parse(written) as { owner: string }).owner
  }
}


test('tras una recarga, un subagente que ya trabajaba aparece al momento; uno terminado no', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({
    value: [
      { id: 'a1', cwd: ROOT, status: 'running', type: 'general-purpose', description: 'Perf review' },
      { id: 'a2', cwd: ROOT, status: 'completed', type: 'Explore', description: 'Old search' },
    ],
  }) as never)

  // Ningún evento de esos agentes: el mod acaba de cargarse.
  await $.command.run(run(''))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  // El panel ya no pinta el tipo de un agente: solo su nombre.
  expect((await ui.find({ type: 'Text', text: /Perf review/ }))?.text).toBe('Perf review')
  expect(await ui.find({ type: 'Text', text: /Old search/ })).toBeUndefined()
  await ui.unmount()
})

test('sin título automático, main deja de buscarlo tras 3 turnos (hasta un /rename o /clear)', async ($, on) => {
  let reads = 0
  const transcript = '{"type":"user","message":"hola"}'
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('clock.every', () => ({ value: undefined }))
  on('session.info', () => {
    reads++
    return { value: { transcriptPath: '/t/s1.jsonl' } } as never
  })
  on('fs.stat', () => ({ value: { size: transcript.length } }) as never)
  on('fs.read', () => ({ value: transcript }) as never)
  on('turn.complete', (_, e) => ({ text: e.answer }))
  const settle = async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve()
  }
  const turn = () => $.turn.complete({ answer: 'ok', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' })

  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await settle()
  for (let i = 0; i < 6; i++) await turn()
  await settle()
  expect(reads).toBe(1 + 3)
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  for (let i = 0; i < 6; i++) await turn()
  await settle()
  expect(reads).toBe(1 + 3 + 3)
})

test('worktree se compara con la carpeta del arranque, no con la actual tras un cd de main', async ($, on) => {
  let cwd = ROOT
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', () => ({ value: undefined }))
  on('session.cwd', () => ({ value: cwd }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({ value: [{ id: 'a1', cwd: ROOT, status: 'running', type: 'Explore', description: 'leer' }] }) as never)
  on('tool.check', () => ({ decision: 'allow' }))
  on('tool.run', () => ({ result: {} }))

  const owner = lockOwnerRig(on, $)

  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  cwd = `${ROOT}/packages/x` // el Bash de main hizo cd
  await $.tool.call({ tool: 'Read', file_path: `${ROOT}/a.ts`, agentId: 'a1' })
  await $.command.run(run(''))
  expect(await owner('a1')).toBe('leer (Explore) · pnpm verify')
})

/** Montaje mínimo para los tests de permisos: un turno de main en marcha. */
function permissionRig(on: On) {
  // Ningún hook contesta el diálogo: queda abierto, esperando a una persona.
  on('classic.PermissionRequest', () => ({}))
  on('tool.run', () => ({ result: {} }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
}

async function paneText($: Engine, re: RegExp): Promise<string | undefined> {
  for (let i = 0; i < 50; i++) await Promise.resolve()
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  const t = await ui.find({ type: 'Text', text: re })
  await ui.unmount()
  return t?.text
}

test('el tiempo en un diálogo de permiso no cuenta en la vida del agente', async ($, on) => {
  permissionRig(on)
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls' } })
  const timers = globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }
  await new Promise<void>(r => timers.setTimeout(r, 1_600))
  await $.tool.run({ tool: 'Bash', command: 'ls', tool_use_id: 'u1' })
  // 1,6 s de reloj, casi todo en el diálogo: main lleva 0:00, no 0:02.
  expect(await paneText($, /^\d+:\d\d$/)).toBe('0:00')
})

test('dos diálogos abiertos: la pausa sigue hasta que corren las dos herramientas', async ($, on) => {
  permissionRig(on)
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls' } })
  await $.classic.PermissionRequest({ tool_name: 'Edit', tool_input: { file_path: `${ROOT}/a` } })
  await $.tool.run({ tool: 'Read', file_path: `${ROOT}/b`, tool_use_id: 'u2' }) // sin diálogo: no cierra nada
  await $.tool.run({ tool: 'Bash', command: 'ls', tool_use_id: 'u3' })
  expect(await paneText($, /Waiting for you \d/)).toBeDefined()
  await $.tool.run({ tool: 'Edit', file_path: `${ROOT}/a`, old_string: 'a', new_string: 'b', tool_use_id: 'u4' })
  expect(await paneText($, /Waiting for you \d/)).toBeUndefined()
})

test('un permiso denegado cierra la pausa en el paso siguiente o al acabar el turno', async ($, on) => {
  permissionRig(on)
  on('turn.step', async function* (_, e) {
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [] } as never
  })
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'rm x' } })
  expect(await paneText($, /Waiting for you \d/)).toBeDefined()
  const stream = $.turn.step({ turnId: 't1', index: 1, model: 'claude-opus-5-5', messageCount: 2 })
  for await (const _ of stream) {
    // nada que mirar
  }
  expect(await paneText($, /Waiting for you \d/)).toBeUndefined()

  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'rm y' } })
  expect(await paneText($, /Waiting for you \d/)).toBeDefined()
  await $.turn.complete({ answer: '', durationMs: 1, isAborted: true, turnId: 't1', reason: 'aborted' })
  expect(await paneText($, /Waiting for you \d/)).toBeUndefined()
})

test('un PermissionDenied cierra justo el diálogo de esa herramienta', async ($, on) => {
  permissionRig(on)
  on('classic.PermissionDenied', () => ({}))
  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'rm x' } })
  await $.classic.PermissionRequest({ tool_name: 'Edit', tool_input: { file_path: `${ROOT}/a` } })
  await $.classic.PermissionDenied({ tool_name: 'Bash', tool_input: { command: 'rm x' }, tool_use_id: 'u1', reason: 'no' })
  expect(await paneText($, /Waiting for you \d/)).toBeDefined()
  await $.classic.PermissionDenied({ tool_name: 'Edit', tool_input: { file_path: `${ROOT}/a` }, tool_use_id: 'u2', reason: 'no' })
  expect(await paneText($, /Waiting for you \d/)).toBeUndefined()
})

test('tras una recarga, un subagente adoptado sale con su modelo antes de ningún paso', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({
    value: [{ id: 'a1', cwd: ROOT, status: 'running', type: 'general-purpose', description: 'Perf review', model: 'claude-opus-5-5', effort: 'high', tokenCount: 0 }],
  }) as never)
  await $.command.run(run(''))
  expect(await paneText($, /^Opu-/)).toBe('Opu-5.5-High')
})

test('main sale con su modelo desde el arranque, sin esfuerzo hasta su primera petición', async ($, on) => {
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('clock.every', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))
  on('ui.status', () => ({ value: undefined }))
  on('session.model', () => ({ value: 'claude-sonnet-5-5' }))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(await paneText($, /^Son-/)).toBe('Son-5.5')
})
