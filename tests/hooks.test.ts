import { expect, test } from 'claude-code/testing'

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

test('el panel se dibuja en terminal y desktop; /timings reset responde', async ($, on) => {
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: ROOT }))
  on('fs.write', () => ({ value: { isSet: true, version: 1 } }))
  on('fs.remove', () => ({ value: { isDeleted: true, version: 1 } }))
  on('tool.call', () => ({ result: {} }))
  on('tool.run', () => ({ result: {} }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('agent.list', () => ({ value: [] }))

  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Bash', command: 'pnpm vitest run' })
  await $.tool.call({ tool: 'Bash', command: 'scripts/check.sh --fast' })
  expect((await $.command.run(run(''))).text).toContain('Timings pane open')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^🤖 main$/ }))?.text).toBe('🤖 main')
    expect((await ui.find({ type: 'Text', text: /^0:00$/ }))?.text).toBe('0:00')
    expect(await ui.find({ type: 'Text', text: /█/ })).toBeUndefined()
    expect((await ui.find({ type: 'Text', text: /^time$/ }))).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /permissions auto-approved/ })).toBeUndefined()
    await ui.unmount()
  }

  expect((await $.command.run(run('reset'))).text).toContain('reset')
})
