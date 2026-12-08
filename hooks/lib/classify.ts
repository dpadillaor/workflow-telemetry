// Clasifica un comando Bash por su intención real, quitando envoltorios
// (pnpm exec, npx, uv run, corepack, variables de entorno, bash scripts/x.sh).

export type Category =
  | 'gate'
  | 'git'
  | 'gh'
  | 'lint'
  | 'tests'
  | 'db'
  | 'deps'
  | 'other'

export type Classified = { category: Category; sub: string }

export const CATEGORY_LABEL: Record<Category, string> = {
  gate: '🚦 quality-gate',
  git: '🌿 git',
  gh: '🐙 github (gh)',
  lint: '🧹 lint/format/types',
  tests: '🧪 tests',
  db: '🗄️ db/schema',
  deps: '📦 deps/build',
  other: '🔧 otros',
}

// Prioridad cuando un comando encadena varias cosas (`cd x && pnpm test`).
const PRIORITY: Category[] = ['gate', 'tests', 'db', 'lint', 'deps', 'gh', 'git', 'other']

const NOISE = new Set(['cd', 'export', 'echo', 'sleep', 'true', 'set', 'source', '.', 'printf'])
const RUNNERS = new Set(['pnpm', 'npm', 'yarn', 'bun'])
const LINT = new Set(['oxlint', 'oxfmt', 'eslint', 'prettier', 'ruff', 'biome', 'tsc', 'typecheck', 'mypy', 'pyright', 'spec:check', 'lint', 'format', 'fmt'])
const TESTS = new Set(['vitest', 'jest', 'pytest', 'test', 'playwright', 'e2e', 'mocha'])
const DB = new Set(['prisma', 'db:generate', 'db:migrate', 'db:migrate:check', 'db:reset', 'db:push', 'db:seed'])
const BUILD = new Set(['docker', 'docker-compose', 'build', 'tsup', 'vite', 'webpack', 'make'])
const INSTALL = new Set(['install', 'i', 'add', 'ci', 'remove', 'update', 'up'])

/** Parte el comando en segmentos por `&&`, `||`, `;`, `|` y saltos de línea. */
export function segments(command: string): string[] {
  return command
    .split(/&&|\|\||;|\||\n/)
    .map(s => s.trim())
    .filter(Boolean)
}

function tokens(segment: string): string[] {
  return segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? []
}

function skipEnv(t: string[]): string[] {
  let i = 0
  const wrapper = (x: string) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(x) || x === 'env' || x === 'time' || x === 'command'
  while (i < t.length && wrapper(t[i] ?? '')) i++
  return t.slice(i)
}

function skipRunnerFlags(t: string[], from: number): number {
  let i = from
  while (i < t.length && (t[i] ?? '').startsWith('-')) {
    // flags con valor: --filter x, -C dir, --dir x
    if (/^(--filter|-F|-C|--dir|--prefix|-w|--workspace)$/.test(t[i] ?? '')) i++
    i++
  }
  return i
}

/** Quita envoltorios y devuelve [ejecutable, ...args] tal como se pretende. */
export function unwrap(segment: string): string[] {
  let t = skipEnv(tokens(segment))
  for (let guard = 0; guard < 6 && t.length > 0; guard++) {
    const head = t[0] ?? ''
    if (head === 'corepack' || head === 'npx' || head === 'bunx' || head === 'pnpx') t = t.slice(1)
    else if (head === 'uv' && t[1] === 'run') t = t.slice(2)
    else if ((head === 'bash' || head === 'sh' || head === 'zsh') && t[1] && !t[1].startsWith('-')) t = t.slice(1)
    else if (RUNNERS.has(head)) {
      const i = skipRunnerFlags(t, 1)
      const verb = t[i]
      if (verb === 'exec' || verb === 'run' || verb === 'dlx' || verb === 'x') t = t.slice(skipRunnerFlags(t, i + 1))
      else return [head, ...t.slice(i)]
    } else break
  }
  return t
}

function base(path: string): string {
  return path.replace(/^\.\//, '').split('/').pop() ?? path
}

function classifyTokens(t: string[]): Classified | undefined {
  if (t.length === 0) return undefined
  const [head = '', ...rest] = t
  const name = base(head)
  if (NOISE.has(name)) return undefined
  if (name === 'check.sh') return { category: 'gate', sub: rest.includes('--fast') ? 'check.sh --fast' : 'check.sh (completo)' }
  if (name === 'git-cleanup.sh') return { category: 'git', sub: 'git-cleanup.sh' }
  if (name === 'test-fast.sh') return { category: 'tests', sub: 'test-fast.sh' }
  if (name === 'scratch-db.sh' || name === 'db-reset.sh') return { category: 'db', sub: name }
  if (name === 'git') return { category: 'git', sub: `git ${firstWord(rest)}`.trim() }
  if (name === 'gh') return { category: 'gh', sub: `gh ${firstWord(rest)}`.trim() }
  if (name === 'cargo' && rest[0] === 'test') return { category: 'tests', sub: 'cargo test' }
  if (name === 'go' && rest[0] === 'test') return { category: 'tests', sub: 'go test' }
  if (RUNNERS.has(name)) return classifyRunner(name, rest)
  return classifyName(name, rest)
}

function firstWord(rest: string[]): string {
  return rest.find(r => !r.startsWith('-')) ?? ''
}

function classifyRunner(runner: string, rest: string[]): Classified {
  const verb = rest[0] ?? ''
  if (INSTALL.has(verb)) return { category: 'deps', sub: `${runner} ${verb}` }
  if (verb === 'verify') return { category: 'gate', sub: `${runner} verify` }
  return classifyName(verb, rest.slice(1), runner)
}

function classifyName(name: string, rest: string[], runner?: string): Classified {
  const label = runner ? `${runner} ${name}` : name
  if (name === 'verify') return { category: 'gate', sub: label }
  if (name === 'prisma') return { category: 'db', sub: `prisma ${firstWord(rest)}`.trim() }
  if (DB.has(name) || name.startsWith('db:')) return { category: 'db', sub: label }
  if (TESTS.has(name) || name.startsWith('test:')) return { category: 'tests', sub: label }
  if (LINT.has(name) || name.startsWith('lint') || name.startsWith('typecheck')) return { category: 'lint', sub: label }
  if (BUILD.has(name) || name.startsWith('build')) return { category: 'deps', sub: label }
  return { category: 'other', sub: label || '(vacío)' }
}

/** Clasifica un comando completo: el segmento de mayor prioridad gana. */
export function classifyBash(command: string): Classified {
  const found = segments(command)
    .map(s => classifyTokens(unwrap(s)))
    .filter((c): c is Classified => c !== undefined)
  if (found.length === 0) return { category: 'other', sub: base(unwrap(command)[0] ?? 'bash') }
  return found.sort((a, b) => PRIORITY.indexOf(a.category) - PRIORITY.indexOf(b.category))[0] ?? { category: 'other', sub: 'bash' }
}
