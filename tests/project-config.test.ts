import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { lockGroupOf, lockGroups } from '../hooks/lock/groups'
import { NO_PROJECT_CONFIG, createProjectSource, parseProjectConfig, projectConfig } from '../hooks/project-config'
import type { ProjectFiles } from '../hooks/project-config'
import { invocation } from '../hooks/shell/parse'
import { compilePattern, matchPattern } from '../hooks/shell/patterns'
import { categoryRules } from '../hooks/telemetry/categories'
import { classifyBash } from '../hooks/telemetry/classify'
import { SPEC_STUDIO_JSON, SPEC_STUDIO_STAT, projectFileOf } from './spec-studio'

const ROOT = '/home/u/repos/app'
const FILE = projectFileOf(ROOT)

const matches = (pattern: string, command: string) => matchPattern(compilePattern(pattern)!, invocation(command))?.words.join(' ')

test('patrones: gestor de paquetes intercambiable, rutas y comodín dentro de una palabra', async () => {
  // Un patrón con gestor vale por cualquiera y con o sin `run`; solo un script de paquete.
  for (const cmd of ['pnpm verify', 'pnpm run verify', 'npm run verify', 'yarn verify', 'pnpm -s verify', 'corepack pnpm verify', 'pnpm --filter x verify']) {
    expect({ cmd, m: matches('pnpm verify', cmd) !== undefined }).toEqual({ cmd, m: true })
  }
  for (const cmd of ['rg verify', 'echo verify', 'verify', 'pnpm verifyx', 'git commit -m "pnpm verify"']) {
    expect({ cmd, m: matches('pnpm verify', cmd) }).toEqual({ cmd, m: undefined })
  }
  // Una ruta: relativa, con ./, por bash o absoluta; no como argumento de otro comando.
  for (const cmd of ['scripts/check.sh', './scripts/check.sh --fast', 'bash scripts/check.sh', '/home/u/repos/app/scripts/check.sh']) {
    expect({ cmd, m: matches('scripts/check.sh', cmd) }).toEqual({ cmd, m: 'check.sh' })
  }
  for (const cmd of ['cat scripts/check.sh', 'other/check.sh', 'scripts/check.shx', 'myscripts/check.sh']) {
    expect({ cmd, m: matches('scripts/check.sh', cmd) }).toEqual({ cmd, m: undefined })
  }
  // Sin `/`, el nombre sin carpeta.
  expect(matches('check.sh', './scripts/check.sh')).toBe('check.sh')
  // El comodín no pasa de la palabra; varias palabras son un principio de comando.
  expect(matches('pnpm db:*', 'pnpm db:migrate:check')).toBe('pnpm db:migrate:check')
  expect(matches('pnpm db:*', 'echo db:migrate')).toBeUndefined()
  expect(matches('pnpm db:*', 'pnpm dbx')).toBeUndefined()
  expect(matches('prisma generate', 'npx prisma generate --schema x')).toBe('prisma generate')
  expect(matches('prisma generate', 'pnpm prisma generate')).toBe('pnpm prisma generate')
  expect(matches('prisma generate', 'echo prisma generate')).toBeUndefined()
  expect(matches('prisma generate', 'prisma')).toBeUndefined()
  expect(matches('scripts/check.sh --fast', 'scripts/check.sh')).toBeUndefined()
})

test('sin fichero solo hay lo general: deps, y gate/db por nombres de costumbre', async () => {
  expect(lockGroupOf('pnpm install')).toBe('deps')
  expect(lockGroupOf('bun add x')).toBe('deps')
  expect(lockGroupOf('install -m 644 a b')).toBeUndefined()
  for (const cmd of ['scripts/check.sh', 'pnpm verify', 'pnpm db:migrate', 'prisma generate', 'scripts/scratch-db.sh x']) {
    expect({ cmd, lock: lockGroupOf(cmd) }).toEqual({ cmd, lock: undefined })
  }
  const cases: [string, string, string][] = [
    ['scripts/check.sh --fast', 'other', 'check.sh'],
    ['pnpm verify', 'other', 'pnpm verify'],
    ['pnpm db:migrate', 'other', 'pnpm db:migrate'],
    ['pnpm spec:check', 'other', 'pnpm spec:check'],
    ['scripts/git-cleanup.sh', 'other', 'git-cleanup.sh'],
    ['make check', 'gate', 'make check'],
    ['pre-commit run --all-files', 'gate', 'pre-commit run'],
    ['make test', 'tests', 'make test'],
    ['make', 'deps', 'make'],
    ['npx prisma migrate dev', 'db', 'prisma migrate'],
    ['pnpm drizzle-kit push', 'db', 'pnpm drizzle-kit'],
  ]
  for (const [cmd, category, sub] of cases) expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
})

test('lo del fichero se suma a lo de por defecto', async () => {
  const { config } = parseProjectConfig(JSON.stringify({
    locks: { deps: ['uv sync'], gpu: ['python train.py'] },
    categories: { gate: ['scripts/ci.sh'], deps: ['uv sync'] },
  }))
  const groups = lockGroups(config!.locks)
  expect(groups.map(g => g.name)).toEqual(['deps', 'gpu'])
  expect(lockGroupOf('uv sync', groups)).toBe('deps')
  expect(lockGroupOf('pnpm install', groups)).toBe('deps')
  expect(lockGroupOf('cd x && python train.py --epochs 2', groups)).toBe('gpu')
  const rules = categoryRules(config!.categories)
  expect(classifyBash('./scripts/ci.sh', rules)).toEqual({ category: 'gate', sub: 'ci.sh' })
  expect(classifyBash('make check', rules)).toEqual({ category: 'gate', sub: 'make check' })
  expect(classifyBash('uv sync', rules)).toEqual({ category: 'deps', sub: 'uv sync' })
  expect(classifyBash('pnpm install', rules)).toEqual({ category: 'deps', sub: 'pnpm install' })
  // Un grupo del fichero va antes que los de por defecto: `pnpm install && pnpm verify` es del suyo.
  const spec = lockGroups(parseProjectConfig(SPEC_STUDIO_JSON).config!.locks)
  expect(lockGroupOf('pnpm install && pnpm verify', spec)).toBe('quality-and-db')
})

test('el fichero se valida: JSON roto o tipos malos lo invalidan; claves desconocidas se avisan', async () => {
  expect(parseProjectConfig('{ "locks": ').config).toBeUndefined()
  expect(parseProjectConfig('[]').config).toBeUndefined()
  expect(parseProjectConfig('{ "locks": ["a"] }').config).toBeUndefined()
  expect(parseProjectConfig('{ "locks": { "g": "pnpm verify" } }').config).toBeUndefined()
  expect(parseProjectConfig('{ "categories": { "gate": [1] } }').config).toBeUndefined()
  expect(parseProjectConfig('{ "locks": { "../x": ["a"] } }').config).toBeUndefined()
  expect(parseProjectConfig('{}')).toEqual({ config: { locks: {}, categories: {} }, problems: [] })
  const unknown = parseProjectConfig('{ "lock": {}, "categories": { "gates": ["x"], "gate": ["y"] } }')
  expect(unknown.config).toEqual({ locks: {}, categories: { gate: ['y'] } })
  expect(unknown.problems).toEqual(['unknown keys ignored: lock, categories.gates'])
})

/** Un disco de mentira con el fichero del proyecto (undefined: no existe); cuenta lecturas y avisos. */
function fakeFiles(file: { text: string; mtimeMs: number } | undefined) {
  const seen = { stats: 0, reads: 0, toasts: [] as string[], file }
  const files: ProjectFiles = {
    root: async () => `${ROOT}/.claude/worktrees/x`,
    stat: async path => {
      seen.stats++
      return path === FILE && seen.file ? { kind: 'file', size: seen.file.text.length, mtimeMs: seen.file.mtimeMs, version: seen.file.mtimeMs } : undefined
    },
    read: async () => {
      seen.reads++
      return seen.file?.text
    },
    warn: text => {
      seen.toasts.push(text)
    },
  }
  return { seen, files }
}

test('se lee de la raíz del repo (también desde un worktree) y solo se relee si cambia', async () => {
  const { seen, files } = fakeFiles({ text: '{ "categories": { "gate": ["scripts/ci.sh"] } }', mtimeMs: 1 })
  const src = createProjectSource(0)
  expect((await projectConfig(files, src)).categories).toEqual({ gate: ['scripts/ci.sh'] })
  await projectConfig(files, src)
  expect(seen.reads).toBe(1)
  seen.file = { text: '{ "categories": { "gate": ["scripts/gate.sh"] } }', mtimeMs: 2 }
  expect((await projectConfig(files, src)).categories).toEqual({ gate: ['scripts/gate.sh'] })
  expect(seen.reads).toBe(2)
  seen.file = undefined
  expect(await projectConfig(files, src)).toBe(NO_PROJECT_CONFIG)

  // Con el intervalo de verdad, varias consultas seguidas no tocan el disco.
  const slow = createProjectSource()
  await projectConfig(files, slow)
  const stats = seen.stats
  for (let i = 0; i < 5; i++) await projectConfig(files, slow)
  expect(seen.stats).toBe(stats)
  await projectConfig(files, slow, true)
  expect(seen.stats).toBe(stats + 1)
})

test('un fichero inválido se ignora con un aviso por versión; uno con claves de más se usa y avisa', async () => {
  const { seen, files } = fakeFiles({ text: '{ "locks": { "g": "x" } }', mtimeMs: 1 })
  const src = createProjectSource(0)
  expect(await projectConfig(files, src)).toBe(NO_PROJECT_CONFIG)
  await projectConfig(files, src)
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toContain('ignored, using defaults')

  seen.file = { text: '{ "categories": { "gate": ["scripts/ci.sh"] }, "extra": 1 }', mtimeMs: 2 }
  expect((await projectConfig(files, src)).categories).toEqual({ gate: ['scripts/ci.sh'] })
  await projectConfig(files, src)
  expect(seen.toasts.length).toBe(2)
  expect(seen.toasts[1]).toContain('unknown keys ignored: extra')
})

const PANE = {
  plugin: 'workflow-telemetry',
  component: 'Pane',
  requestId: 'timings',
  surface: 'terminal',
  props: { title: 'Timings', isFocused: false, bodyColumns: 56, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

async function paneHas($: Engine, re: RegExp): Promise<boolean> {
  for (let i = 0; i < 50; i++) await Promise.resolve()
  const ui = await $.ui.mount(PANE)
  const t = await ui.find({ type: 'Text', text: re })
  await ui.unmount()
  return t !== undefined
}

test('el mod usa el fichero del proyecto: categoría en el panel y lock del grupo', async ($, on) => {
  const toasts: string[] = []
  on('session.root', () => ({ value: ROOT }))
  on('fs.stat', (_, e) => {
    if (e.path !== FILE) throw new Error('ENOENT')
    return { value: SPEC_STUDIO_STAT }
  })
  on('fs.read', () => ({ value: SPEC_STUDIO_JSON }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined } as never
  })
  const locks: string[] = []
  on('fs.write', (_, e) => {
    locks.push(e.path)
    return { value: { isSet: true, version: 1 } }
  })
  on('fs.remove', () => ({ value: { isDeleted: true, version: 1 } }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('tool.run', () => ({ result: {} }))

  await $.turn.start({ text: 'hola', turnId: 't1' })
  await $.tool.run({ tool: 'Bash', command: 'pnpm run verify', tool_use_id: 'u1' })
  expect(await paneHas($, /Quality gate/)).toBe(true)
  expect(locks.some(p => p.endsWith('-quality-and-db.lock'))).toBe(true)
  expect(toasts).toEqual([])
})

test('nombres traicioneros: un grupo «constructor» es un grupo más; «__proto__» no es nombre válido', async () => {
  const { config, problems } = parseProjectConfig('{"locks":{"constructor":["make db"]},"categories":{"__proto__":["y"],"constructor":["z"]}}')
  expect(config).toBeDefined()
  expect(problems.some(p => p.includes('categories.__proto__') && p.includes('categories.constructor'))).toBe(true)
  const groups = lockGroups(config?.locks ?? {})
  expect(lockGroupOf('make db', groups)).toBe('constructor')
  expect(lockGroupOf('ls', groups)).toBeUndefined()
  expect(classifyBash('ls', categoryRules(config?.categories ?? {})).category).toBe('read')
  // Un grupo «__proto__» invalida el fichero entero (aviso y valores por defecto), sin romper nada.
  expect(parseProjectConfig('{"locks":{"__proto__":["make x"]}}').config).toBeUndefined()
})
