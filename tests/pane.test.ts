import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import { fitName } from '../hooks/ui/pane'
import type { Engine } from 'claude-code/testing'

const ROOT = '/home/u/repos/app'
const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const
const run = { command: 'timings', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } } as const
const timers = globalThis as unknown as { setTimeout: (f: () => void, ms: number) => void }
const wait = (ms: number) => new Promise<void>(r => timers.setTimeout(r, ms))

/** Lo que se ve del panel: cada texto de una línea, en orden. */
async function texts($: Engine): Promise<string[]> {
  const ui = await $.ui.mount(PANE)
  const all = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()
  return all
}

test('cada agente se pliega y despliega con su fila; sigue así tras refrescar y un /clear lo despliega', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  // Cada Read tarda un poco de verdad: main tiene su línea de Read/search.
  on('tool.run', async () => {
    await wait(30)
    return { result: {} }
  })
  on('agent.list', () => ({
    value: [
      { id: 'a1', cwd: ROOT, status: 'running', type: 'general-purpose', description: 'Builder' },
      { id: 'a2', cwd: ROOT, status: 'running', type: 'Explore', description: 'Searcher', parentId: 'a1' },
    ],
  }) as never)

  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.tool.run({ tool: 'Read', file_path: `${ROOT}/a.ts`, tool_use_id: 'u1' })
  await $.command.run(run)

  // Por defecto, todo desplegado.
  let seen = await texts($)
  expect(seen.filter(x => x === '▾ ')).toHaveLength(3)
  expect(seen).toContain('Builder')
  expect(seen).toContain('Searcher')
  expect(seen.some(x => /Read\/search/.test(x))).toBe(true)

  // Plegar el builder esconde a su subagente; main y lo suyo siguen.
  const ui = await $.ui.mount(PANE)
  await ui.press({ key: 'agent:a1' })
  expect((await ui.findAll({ type: 'Text', text: /^Searcher$/ })).length).toBe(0)
  expect((await ui.findAll({ type: 'Text', text: /^▸ $/ })).length).toBe(1)
  await ui.unmount()

  // Un refresco (otra herramienta) no lo despliega.
  await $.tool.run({ tool: 'Read', file_path: `${ROOT}/b.ts`, tool_use_id: 'u2' })
  seen = await texts($)
  expect(seen).toContain('Builder')
  expect(seen).not.toContain('Searcher')

  // Plegar main deja solo su línea; pulsar otra vez lo despliega.
  const again = await $.ui.mount(PANE)
  await again.press({ key: 'agent:main' })
  let now = (await again.findAll({ type: 'Text' })).map(t => t.text)
  expect(now).not.toContain('Builder')
  expect(now.some(x => /Read\/search/.test(x))).toBe(false)
  await again.press({ key: 'agent:main' })
  now = (await again.findAll({ type: 'Text' })).map(t => t.text)
  expect(now).toContain('Builder')
  await again.unmount()

  // /clear: todo vuelve a verse desplegado.
  await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } })
  await $.command.run(run)
  seen = await texts($)
  expect(seen).toContain('Searcher')
  expect(seen.filter(x => x === '▸ ')).toHaveLength(0)
})

/** El arranque de una sesión con el reloj de mentira: cuenta las listas de agentes y los redibujos. */
function counted(on: On) {
  const n = { lists: 0, redraws: 0 }
  on('command.register', () => ({ value: { command: 'timings' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: ROOT }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', () => ({ result: {} }))
  on('agent.list', () => {
    n.lists++
    return { value: [] }
  })
  on('ui.invalidate', () => {
    n.redraws++
    return { value: undefined }
  })
  return n
}

test('sin cambios ni relojes en marcha, el tick no redibuja ni pide la lista de agentes', async ($, on) => {
  const clock = mock.clock(on)
  const n = counted(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await clock.settle()
  const atStart = n.redraws
  // Los primeros ticks piden la lista (adoptar subagentes que ya corrían tras una recarga)…
  await clock.advance(2_000 * 3)
  expect(n.lists).toBe(1 + 3)
  // …y luego, sin subagentes conocidos, ya no; tampoco se redibuja nada.
  await clock.advance(2_000 * 5)
  expect(n.lists).toBe(1 + 3)
  expect(n.redraws).toBe(atStart)

  // Un subagente conocido: la lista vuelve a pedirse en cada tick.
  await $.tool.run({ tool: 'Read', file_path: `${ROOT}/a.ts`, tool_use_id: 'u1', agentId: 'a1' })
  await clock.advance(2_000 * 2)
  expect(n.lists).toBe(1 + 3 + 2)

  // Un turno en marcha: su reloj avanza, así que cada tick redibuja.
  await $.turn.start({ text: 'hola', turnId: 't1' })
  const before = n.redraws
  await clock.advance(2_000 * 3)
  expect(n.redraws).toBeGreaterThanOrEqual(before + 3)
})

test('varios cambios con prisa seguidos se dibujan una sola vez, 150 ms después', async ($, on) => {
  const clock = mock.clock(on)
  const n = counted(on)
  on('classic.PermissionRequest', () => ({}))
  on('classic.PermissionDenied', () => ({}))
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'rm x' } })
  await $.classic.PermissionRequest({ tool_name: 'Edit', tool_input: { file_path: `${ROOT}/a` } })
  await $.classic.PermissionDenied({ tool_name: 'Bash', tool_input: { command: 'rm x' }, tool_use_id: 'u1', reason: 'no' })
  await clock.settle()
  expect(n.redraws).toBe(0)
  await clock.advance(150)
  expect(n.redraws).toBe(1)
  // Y el panel, al dibujar, ya está al día: sigue esperando el permiso de Edit.
  expect((await texts($)).some(x => /Waiting for you \d/.test(x))).toBe(true)
})

test('al arrancar se borra la línea de estado que dejara una versión anterior', async ($, on) => {
  const n = counted(on)
  const statuses: (string | undefined)[] = []
  on('ui.status', (_, e) => {
    statuses.push(e.text)
    return { value: undefined }
  })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(statuses).toEqual([undefined])

})

test('fitName corta con «…» al ancho que queda, nunca por debajo del mínimo, y no corta si cabe', async () => {
  expect(fitName('Builder', 20)).toBe('Builder')
  expect(fitName('Builder', 7)).toBe('Builder')
  expect(fitName('Review the whole diff', 10)).toBe('Review th…')
  expect(fitName('Review the whole diff', 2)).toBe('Revie…') // MIN_NAME = 6
  // Por columnas: un emoji o un carácter CJK ocupa dos, una marca combinante ninguna.
  expect(fitName('🤖🤖🤖🤖🤖🤖🤖🤖', 7)).toBe('🤖🤖🤖…')
  expect(fitName('漢字漢字漢字', 7)).toBe('漢字漢…')
  expect(fitName('e\u0301'.repeat(10), 6)).toBe(`${'e\u0301'.repeat(5)}…`)
  expect(fitName('✔\uFE0F✔\uFE0F✔\uFE0F✔\uFE0F', 6)).toBe('✔\uFE0F✔\uFE0F…')
})

test('en un panel estrecho, un nombre largo queda en una línea terminada en «…»', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('agent.list', () => ({
    value: [{ id: 'a1', cwd: ROOT, status: 'running', type: 'general-purpose', description: 'Review the whole diff of the collapsible agents feature' }],
  }) as never)
  await $.command.run(run)
  const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns: 50 } })
  const name = (await ui.findAll({ type: 'Text', text: /^Review/ }))[0]?.text ?? ''
  await ui.unmount()
  expect(name.endsWith('…')).toBe(true)
  expect(name).not.toContain('\n')
  // Rama, flecha, punto, icono, tiempo y modelo caben al lado en las 50 columnas.
  expect([...name].length).toBeLessThanOrEqual(50 - 4 - 2 - 2 - 3 - 8 - 6 - 9)
})

test('en un panel muy estrecho, el aviso de espera se quita antes que dejar el nombre sin sitio', async ($, on) => {
  on('session.cwd', () => ({ value: ROOT }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('classic.PermissionRequest', () => ({}))
  on('agent.list', () => ({ value: [{ id: 'a1', cwd: ROOT, status: 'running', type: 'Explore', description: 'Searcher agent' }] }) as never)
  await $.command.run(run)
  await $.classic.PermissionRequest({ tool_name: 'Bash', tool_input: { command: 'ls' }, agent_id: 'a1' } as never)
  const waiting = async (bodyColumns: number) => {
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, bodyColumns } })
    const t = await ui.find({ type: 'Text', text: /Waiting for you \d/ })
    await ui.unmount()
    return t !== undefined
  }
  expect(await waiting(90)).toBe(true)
  expect(await waiting(44)).toBe(false)
})

test('la leyenda ocupa todo el ancho del panel: su recuadro no se encoge a su texto', async ($, on) => {
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  await $.turn.start({ text: 'hola', turnId: 't1' })
  const ui = await $.ui.mount(PANE)
  const tree = await ui.drawn()
  await ui.unmount()
  type El = { type?: string; props?: Record<string, unknown>; children?: unknown }
  const boxes: El[] = []
  const walk = (x: unknown) => {
    if (Array.isArray(x)) return x.forEach(walk)
    if (!x || typeof x !== 'object') return
    const el = x as El
    if (el.props?.borderStyle === 'round') boxes.push(el)
    walk(el.children ?? el.props?.children)
  }
  walk(tree)
  expect(boxes).toHaveLength(1)
  expect(boxes[0]?.props?.alignSelf).toBeUndefined()
  expect(boxes[0]?.props?.width).toBeUndefined()
})

test('un subagente anidado en un panel estrecho no se fuerza al mínimo y su fila no desborda', async () => {
  // Profundidad 2 a 40 columnas: solo quedan 2 para el nombre.
  expect(fitName('Review the whole diff', 2, Math.min(6, Math.max(2, 2)))).toBe('R…')
})
