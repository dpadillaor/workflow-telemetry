import { expect, test } from 'claude-code/testing'

const ROOT = '/home/u/repos/app'
const run = (args: string) => ({
  command: 'tiempos',
  args,
  origin: { kind: 'composer' },
  presentation: { isFullscreen: false, columns: 120 },
}) as const

test('tool.check: un ask en tooling/ pasa a allow; un deny se respeta', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  let verdict: 'ask' | 'deny' = 'ask'
  on('tool.check', () => ({ decision: verdict }))

  const inTooling = { tool: 'Edit', input: { file_path: `${ROOT}/tooling/a.ts`, old_string: 'a', new_string: 'b' } }
  expect((await $.tool.check(inTooling)).decision).toBe('allow')
  expect((await $.tool.check({ tool: 'Edit', input: { file_path: `${ROOT}/src/a.ts`, old_string: 'a', new_string: 'b' } })).decision).toBe('ask')
  expect((await $.tool.check({ tool: 'Bash', input: { command: 'git worktree remove --force .claude/worktrees/x' } })).decision).toBe('allow')

  verdict = 'deny'
  expect((await $.tool.check(inTooling)).decision).toBe('deny')
})

const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'tiempos',
  props: { title: 'Tiempos', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

test('el panel se dibuja en terminal y desktop; /tiempos reset responde', async ($, on) => {
  on('command.register', () => ({ value: { command: 'tiempos' } }))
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
  expect((await $.command.run(run(''))).text).toContain('Panel de tiempos abierto')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /^main/ }))?.text).toMatch(/^main\s+0:00 █+$/)
    expect(await ui.find({ type: 'Text', text: /permisos auto-aprobados/ })).toBeDefined()
    await ui.unmount()
  }

  expect((await $.command.run(run('reset'))).text).toContain('a cero')
})
