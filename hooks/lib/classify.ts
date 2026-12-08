// Clasifica un comando Bash por su intención real, quitando envoltorios
// (pnpm exec, npx, uv run, corepack, variables de entorno, bash scripts/x.sh).

export type Category =
  | 'gate'
  | 'git'
  | 'gh'
  | 'lint'
  | 'format'
  | 'types'
  | 'tests'
  | 'db'
  | 'deps'
  | 'python'
  | 'read'
  | 'other'

export type Classified = { category: Category; sub: string }

export const CATEGORY_LABEL: Record<Category, string> = {
  gate: '🚦 Quality gate',
  git: '🌿 Git',
  gh: '🐙 GitHub (gh)',
  lint: '🧹 Lint',
  format: '🎨 Format',
  types: '🔤 Types',
  tests: '🧪 Tests',
  db: '💾 DB/schema',
  deps: '📦 Deps/build',
  python: '🐍 Python',
  // La misma etiqueta que las herramientas Read/Grep/Glob en tree.ts: suman en una sola línea.
  read: '📖 Read/search',
  other: '🔧 Other',
}

// Prioridad cuando un comando encadena varias cosas (`cd x && pnpm test`).
const PRIORITY: Category[] = ['gate', 'tests', 'db', 'types', 'lint', 'format', 'deps', 'gh', 'git', 'python', 'read', 'other']

const NOISE = new Set(['cd', 'export', 'echo', 'sleep', 'true', 'set', 'source', '.', 'printf'])
/** Gestores de paquetes que ejecutan scripts (`pnpm test`); también los usa el semáforo. */
export const RUNNERS = new Set(['pnpm', 'npm', 'yarn', 'bun'])
// Lint: busca errores y malas prácticas. Format: el formato del código. Types: que los tipos cuadren.
const LINT = new Set(['oxlint', 'eslint', 'ruff', 'biome', 'spec:check', 'lint', 'clippy', 'golangci-lint'])
const FORMAT = new Set(['oxfmt', 'prettier', 'format', 'fmt', 'gofmt', 'black', 'rustfmt'])
const TYPES = new Set(['tsc', 'typecheck', 'mypy', 'pyright', 'vue-tsc'])
const TESTS = new Set(['vitest', 'jest', 'pytest', 'test', 'playwright', 'e2e', 'mocha'])
const DB = new Set(['prisma', 'db:generate', 'db:migrate', 'db:migrate:check', 'db:reset', 'db:push', 'db:seed'])
/** Comandos que solo leen o buscan (como las herramientas Read/Grep/Glob). `sed` y `awk` aparte. */
const READ = new Set(['cat', 'head', 'tail', 'less', 'grep', 'rg', 'find', 'fd', 'ls', 'tree', 'wc', 'stat', 'file', 'du'])
/** Comandos que escriben o borran ficheros: un segmento con ellos nunca es solo lectura. */
const WRITES = new Set(['tee', 'xargs', 'sponge', 'dd', 'cp', 'mv', 'rm'])
const BUILD = new Set(['docker', 'docker-compose', 'build', 'tsup', 'vite', 'webpack', 'make'])
const INSTALL = new Set(['install', 'i', 'add', 'ci', 'remove', 'update', 'up'])

/** Quita el cuerpo de los heredocs (`<<'EOF' … EOF`): es texto o un script, no comandos. */
export function stripHeredocs(command: string): string {
  return command.replace(/(<<-?\s*['"]?(\w+)['"]?)([^\n]*)\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g, '$1$3')
}

/** Python ejecutado: `python3 -`, `python x.py`, `python -c`… (no `python -m pytest`, que es tests). */
export function isPythonCommand(command: string): boolean {
  return segments(command).some(s => classifyTokens(unwrap(s))?.category === 'python')
}

/**
 * Parte el comando en segmentos por `&&`, `||`, `;`, `|` y saltos de línea,
 * salvo dentro de comillas simples o dobles (`git commit -m "a; b"` es uno solo).
 * Los comentarios (`# …` al inicio de una palabra, fuera de comillas) se quitan antes.
 * Si queda una comilla sin cerrar (`echo it's && …`), se parte como antes, sin mirar comillas.
 */
export function segments(command: string): string[] {
  const text = stripHeredocs(command)
  const quoted = splitQuoted(text)
  const parts = quoted ?? text.split(/&&|\|\||;|\||\n/)
  return parts.map(s => s.trim()).filter(Boolean)
}

/** Separadores tras los que empieza una palabra (y por tanto puede empezar un comentario). */
const WORD_START = /[\s;&|()]/

/** Parte respetando comillas y quitando comentarios; undefined si una comilla queda abierta. */
function splitQuoted(text: string): string[] | undefined {
  const out: string[] = []
  let cur = ''
  let quote: '"' | "'" | undefined
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? ''
    if (quote) {
      // Dentro de comillas dobles una barra escapa el carácter siguiente; en simples no.
      if (c === '\\' && quote === '"' && i + 1 < text.length) {
        cur += c + (text[++i] ?? '')
        continue
      }
      if (c === quote) quote = undefined
      cur += c
      continue
    }
    if (c === '\\' && i + 1 < text.length) {
      cur += c + (text[++i] ?? '')
      continue
    }
    // Un comentario llega hasta el salto de línea, que sigue separando segmentos.
    if (c === '#' && (i === 0 || WORD_START.test(text[i - 1] ?? ''))) {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++
      continue
    }
    if (c === '"' || c === "'") quote = c
    if (c === ';' || c === '|' || c === '\n' || (c === '&' && text[i + 1] === '&')) {
      out.push(cur)
      cur = ''
      // `&&` y `||` son dos caracteres.
      if ((c === '&' || c === '|') && text[i + 1] === c) i++
      continue
    }
    cur += c
  }
  if (quote) return undefined
  out.push(cur)
  return out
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
  if (name === 'check.sh') return { category: 'gate', sub: rest.includes('--fast') ? 'check.sh --fast' : 'check.sh (full)' }
  if (name === 'git-cleanup.sh') return { category: 'git', sub: 'git-cleanup.sh' }
  if (name === 'test-fast.sh') return { category: 'tests', sub: 'test-fast.sh' }
  if (name === 'scratch-db.sh' || name === 'db-reset.sh') return { category: 'db', sub: name }
  if (name === 'git') return { category: 'git', sub: `git ${firstWord(rest)}`.trim() }
  if (name === 'gh') return { category: 'gh', sub: `gh ${firstWord(rest)}`.trim() }
  if (name === 'cargo' && rest[0] === 'test') return { category: 'tests', sub: 'cargo test' }
  if (name === 'go' && rest[0] === 'test') return { category: 'tests', sub: 'go test' }
  if (/^python(\d+(\.\d+)?)?$/.test(name)) {
    if (rest[0] === '-m' && rest[1]) return classifyName(rest[1], rest.slice(2), name)
    return { category: 'python', sub: pythonSub(rest) }
  }
  if (RUNNERS.has(name)) return classifyRunner(name, rest)
  if (WRITES.has(name)) return { category: 'other', sub: name }
  if (isReadOnly(name, rest)) return { category: 'read', sub: name }
  // `test` / `[` sin gestor de paquetes es el builtin de la shell (`test -f x`), no los tests.
  if (name === 'test' || name === '[') return undefined
  return classifyName(name, rest)
}

/** Opciones de python que llevan un valor aparte (`-W ignore`, `-X dev`). */
const PYTHON_VALUE_FLAGS = new Set(['-W', '-X', '--check-hash-based-pycs'])

/**
 * «inline script» para `python3 -`, `-c` o un heredoc; si no, el nombre del fichero,
 * saltando antes las opciones (`-u`, `-I`, `-W ignore`).
 */
function pythonSub(rest: string[]): string {
  for (let i = 0; i < rest.length; i++) {
    const r = rest[i] ?? ''
    // `python3 < x.py`: el script es el fichero que entra por stdin.
    if (r === '<') return rest[i + 1] ? base(rest[i + 1] ?? '') : 'inline script'
    // `-`, un heredoc (`<<'EOF'`) o `-c` (también agrupado: `-Ic`).
    if (r === '-' || r.startsWith('<') || /^-[A-Za-z]*c$/.test(r)) return 'inline script'
    if (PYTHON_VALUE_FLAGS.has(r)) i++
    else if (!r.startsWith('-')) return base(r)
  }
  return 'inline script'
}

/**
 * Si el comando solo lee: uno de READ, `sed -n` sin `-i`, o `awk`; y en todos los casos sin
 * redirigir la salida a un fichero (`cat <<'EOF' > f` escribe) ni `find -delete` / `-exec`.
 */
function isReadOnly(name: string, rest: string[]): boolean {
  if (writesFile(rest)) return false
  if (name === 'sed') return rest.includes('-n') && !rest.some(r => r.startsWith('-i') || r.startsWith('--in-place')) && !sedWrites(rest)
  if (name === 'awk') return !rest.some(r => r.startsWith('-i')) && !rest.some(r => AWK_WRITES.test(unquote(r)))
  // `find -delete`, `-exec`/`-execdir`, `-ok` y los que escriben en un fichero (`-fprint`, `-fprintf`, `-fls`).
  if (name === 'find') return !rest.some(r => r === '-delete' || r.startsWith('-exec') || r.startsWith('-ok') || r.startsWith('-fprint') || r === '-fls')
  return READ.has(name)
}

/** Un programa de awk que escribe: redirige (`>`), lanza comandos (`system(`) o manda a una tubería (`print |`). */
const AWK_WRITES = /[>]|system\s*\(|printf?\b[^;{}]*\|/

/** Un script de sed con el comando `w`/`W` (o el flag `w` de `s///w f`): escribe un fichero. */
function sedWrites(rest: string[]): boolean {
  return rest.some(r => !r.startsWith('-') && /(^|[^A-Za-z])[wW]\s+\S/.test(unquote(r)))
}

function unquote(t: string): string {
  return /^(["']).*\1$/s.test(t) ? t.slice(1, -1) : t
}

/** Redirige la salida normal (`>`, `>>`, `1>`, `&>`, `&>>`) a un fichero que no es /dev/null. */
function writesFile(rest: string[]): boolean {
  return rest.some((r, i) => {
    const m = r.match(/^[1&]?>>?(.*)$/)
    if (!m) return false
    const target = m[1] || rest[i + 1] || ''
    return !target.startsWith('&') && target !== '/dev/null'
  })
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
  // `ruff format` / `biome format` / `cargo fmt` son formato aunque la herramienta también haga lint.
  if (FORMAT.has(name) || name.startsWith('format') || FORMAT.has(rest[0] ?? '')) return { category: 'format', sub: label }
  if (TYPES.has(name) || name.startsWith('typecheck') || name.startsWith('types')) return { category: 'types', sub: label }
  if (LINT.has(name) || name.startsWith('lint')) return { category: 'lint', sub: label }
  if (BUILD.has(name) || name.startsWith('build')) return { category: 'deps', sub: label }
  return { category: 'other', sub: label || '(empty)' }
}

/** Clasifica un comando completo: el segmento de mayor prioridad gana. */
export function classifyBash(command: string): Classified {
  const found = segments(command)
    .map(s => classifyTokens(unwrap(s)))
    .filter((c): c is Classified => c !== undefined)
  if (found.length === 0) return { category: 'other', sub: base(unwrap(command)[0] ?? 'bash') }
  // Lectura solo si todo lo que hace es leer (o ruido: cd, echo…): `cat f | tee out` escribe.
  const other = found.find(c => c.category === 'other')
  if (other && found.every(c => c.category === 'read' || c.category === 'other')) return other
  return found.sort((a, b) => PRIORITY.indexOf(a.category) - PRIORITY.indexOf(b.category))[0] ?? { category: 'other', sub: 'bash' }
}
