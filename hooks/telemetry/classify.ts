// Clasifica un comando Bash por su intención real, quitando envoltorios
// (pnpm exec, npx, uv run, corepack, variables de entorno, bash scripts/x.sh).
// Qué comandos caen en cada categoría lo dice la tabla de categories.ts, más los patrones
// del proyecto (categoryRules), que llegan como datos.

import { RUNNERS, base, commandHead, invocation, segments, unquote, unwrap } from '../shell/parse'
import type { Invocation } from '../shell/parse'
import { bestMatch } from '../shell/patterns'
import { CATEGORIES, VERB_COMMANDS, categoryDef, categoryRules } from './categories'
import type { CategoryDef, CategoryId, CategoryRules } from './categories'

export type Classified = { category: CategoryId; sub: string }

/** Ni cuentan ni deciden: `cd x && pnpm test` es tests; `for i in 1 2` y `done` cierran un bucle. */
const NOISE = new Set(['cd', 'export', 'echo', 'sleep', 'true', 'set', 'source', '.', 'printf', 'for', 'done', 'fi', 'esac'])
/**
 * Lo barato: comandos que apenas cuestan (o solo crean algo pequeño). Pierden ante cualquier otro
 * segmento, y si redirigen a un fichero (`uptime > f`) es escribir; un comando caro que redirige
 * (`./bench.sh > out`) sigue siendo lo que es. Los de leer (`grep x f > out`) también son baratos.
 */
const CHEAP: ReadonlySet<string> = new Set([
  'mkdir', 'touch', 'ln', 'chmod', 'chown', 'rmdir', 'echo', 'printf', 'cat', 'tee', 'cd', 'true', 'sleep', 'awk', 'sed',
  'uptime', 'date', 'pwd', 'whoami', 'hostname', 'printenv', 'which', 'basename', 'dirname', 'seq', 'id', 'uname', 'nproc', 'free', 'df',
])
/** Comandos que crean, cambian, mueven o borran ficheros: siempre escriben. */
export const FILE_WRITERS: ReadonlySet<string> = new Set(['mkdir', 'rmdir', 'cp', 'mv', 'rm', 'touch', 'ln', 'chmod', 'chown', 'install', 'sponge', 'truncate'])
/** Opciones de xargs que llevan un valor aparte (`-n 1`, `-I {}`). */
const XARGS_VALUE_FLAGS = new Set(['-n', '-I', '-L', '-P', '-d', '-E', '-s', '-a'])
/** Opciones de python que llevan un valor aparte (`-W ignore`, `-X dev`). */
const PYTHON_VALUE_FLAGS = new Set(['-W', '-X', '--check-hash-based-pycs'])

const READ = categoryDef('read')

/** Python ejecutado: `python3 -`, `python x.py`, `python -c`… (no `python -m pytest`, que es tests). */
export function isPythonCommand(command: string): boolean {
  return segments(command).some(s => classifyTokens(invocation(s), categoryRules())?.category === 'python')
}

/**
 * Un segmento ya sin envoltorios. Primero los patrones (los del proyecto y los de la tabla, por
 * prioridad); luego por nombre. Si lee, no hace nada o es «otro» pero redirige a un fichero, escribe.
 */
function classifyTokens(inv: Invocation, rules: CategoryRules): Classified | undefined {
  const t = inv.words
  if (t.length === 0) return undefined
  for (const r of rules) {
    const m = bestMatch(r.patterns, inv)
    if (m) return { category: r.id, sub: m.words.join(' ') }
  }
  const [head = '', ...rest] = t
  const name = base(head)
  const found = classifyCommand(name, rest, rules)
  // `echo x > f`, `cat > f <<'EOF'`, `grep x f > out`, `uptime > f`: lo barato que redirige escribe;
  // lo que tiene su propia categoría, o un comando caro (`./bench.sh > out`), sigue siendo lo que es.
  const redirectWrites = found === undefined || found.category === 'read' || (found.category === 'other' && isCheapName(name))
  if (redirectWrites && writesFile(t)) return writing(name)
  return found
}

const writing = (sub: string): Classified => ({ category: 'writing', sub })

function classifyCommand(name: string, rest: string[], rules: CategoryRules): Classified | undefined {
  if (NOISE.has(name)) return undefined
  if ((name === 'cargo' || name === 'go') && rest[0] === 'test') return { category: 'tests', sub: `${name} test` }
  if (/^python(\d+(\.\d+)?)?$/.test(name)) {
    if (rest[0] === '-m' && rest[1]) return classifyName(rest[1], rest.slice(2), name)
    return { category: 'python', sub: pythonSub(rest) }
  }
  if (RUNNERS.has(name)) return classifyRunner(name, rest)
  if (FILE_WRITERS.has(name)) return writing(name)
  if (name === 'xargs') return classifyXargs(rest, rules)
  // `tee f` escribe (`tee /dev/null` no); `dd of=f` también; `perl -i` cambia ficheros en su sitio.
  if (name === 'tee') return rest.some(r => !r.startsWith('-') && !r.startsWith('>(') && !NOT_FILES.test(r)) ? writing(name) : { category: 'other', sub: name }
  if (name === 'dd') return rest.some(r => r.startsWith('of=') && !NOT_FILES.test(r.slice(3))) ? writing(name) : { category: 'other', sub: name }
  if (name === 'perl' && rest.some(r => /^-[A-Za-z]*i/.test(r))) return writing(name)
  // Descargar o desempaquetar también deja ficheros en disco.
  if (name === 'wget' || name === 'unzip') return writing(name)
  if (name === 'curl' && rest.some(r => /^-[A-Za-z]*[oO]$/.test(r) || r === '--output' || r.startsWith('--output=') || r.startsWith('--remote-name'))) return writing(name)
  if (name === 'tar' && tarWrites(rest)) return writing(name)
  if (isReadOnly(name, rest)) return { category: 'read', sub: name }
  // Un comando de lectura que aquí escribe (`find -delete`, `sed -i`, `sort -o`) escribe; si hace otra cosa (`awk` con `system(`), es otro.
  if (READ.commands?.includes(name) || name === 'sed' || name === 'awk') return { category: editsFiles(name, rest) ? 'writing' : 'other', sub: name }
  // `test` / `[` sin gestor de paquetes es el builtin de la shell (`test -f x`), no los tests.
  if (name === 'test' || name === '[') return undefined
  return classifyName(name, rest)
}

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
 * Si el comando solo lee: uno de la categoría `read`, `sed -n` sin `-i`, o `awk`; y en todos los
 * casos sin redirigir la salida a un fichero (`cat <<'EOF' > f` escribe).
 * Límite: un `awk` cuyo programa tenga `>` (también una comparación, `$1 > 5`) cuenta como escritura.
 */
function isReadOnly(name: string, rest: string[]): boolean {
  if (writesFile(rest)) return false
  if (name === 'sed') return rest.includes('-n') && !rest.some(r => r.startsWith('-i') || r.startsWith('--in-place')) && !sedWrites(rest)
  if (name === 'awk') return !rest.some(r => r.startsWith('-i')) && !rest.some(r => AWK_WRITES.test(unquote(r)))
  // `find -delete`, `-exec`/`-execdir`, `-ok` y los que escriben en un fichero (`-fprint`, `-fprintf`, `-fls`).
  if (name === 'find') return !rest.some(r => r === '-delete' || r.startsWith('-exec') || r.startsWith('-ok') || r.startsWith('-fprint') || r === '-fls')
  // `sort -o out` escribe; `uniq in out` también (su segundo fichero es la salida).
  if (name === 'sort' && rest.some(r => r === '-o' || r.startsWith('--output'))) return false
  if (name === 'uniq' && rest.filter(r => !r.startsWith('-')).length >= 2) return false
  return READ.commands?.includes(name) ?? false
}

/**
 * Un programa de awk que no solo lee: tiene `>` (una redirección, o una comparación: límite conocido,
 * va a «otro»), lanza comandos (`system(`) o manda a una tubería (`print |`).
 */
const AWK_WRITES = /[>]|system\s*\(|printf?\b[^;{}]*\|/
/** Un programa de awk que escribe un fichero: `print … > "f"` (un `>` suelto, `$1 > 5`, es una comparación). */
const AWK_REDIRECT = /\bprintf?\b[^;{}]*>/

/** `tar` que crea o extrae (c, x, r, u, `--extract`…): deja ficheros en disco; listar (`t`) no. */
function tarWrites(rest: string[]): boolean {
  if (rest.some(r => /^--(extract|get|create|append|update)$/.test(r))) return true
  const mode = rest[0] ?? ''
  return /^-?[A-Za-z]*[xcru]/.test(mode) && !mode.startsWith('--')
}

/**
 * Si un comando de lectura (o sed/awk) que no solo lee escribe ficheros: `sed -i` o `w`, `awk -i inplace`
 * o con `>` en su programa, `find -delete`/`-fprint`/`-fls`/`-exec rm`, `sort -o`, `uniq in out`.
 */
function editsFiles(name: string, rest: string[]): boolean {
  if (name === 'sed') return rest.some(r => r.startsWith('-i') || r.startsWith('--in-place')) || sedWrites(rest)
  if (name === 'awk') return rest.some(r => r.startsWith('-i')) || rest.some(r => AWK_REDIRECT.test(unquote(r)))
  if (name === 'find') {
    return rest.some((r, i) => r === '-delete' || r.startsWith('-fprint') || r === '-fls'
      || ((r.startsWith('-exec') || r.startsWith('-ok')) && FILE_WRITERS.has(base(rest[i + 1] ?? ''))))
  }
  if (name === 'sort') return rest.some(r => r === '-o' || r.startsWith('--output'))
  if (name === 'uniq') return rest.filter(r => !r.startsWith('-')).length >= 2
  return false
}

/** `xargs rm` escribe; `xargs <otro>` es lo que sea ese comando, si se reconoce; si no, otro. */
function classifyXargs(rest: string[], rules: CategoryRules): Classified {
  let i = 0
  while (i < rest.length && (rest[i] ?? '').startsWith('-')) i += XARGS_VALUE_FLAGS.has(rest[i] ?? '') ? 2 : 1
  return classifyTokens({ words: rest.slice(i), isScript: false }, rules) ?? { category: 'other', sub: 'xargs' }
}

/** Un script de sed con el comando `w`/`W` (o el flag `w` de `s///w f`): escribe un fichero. */
function sedWrites(rest: string[]): boolean {
  return rest.some(r => !r.startsWith('-') && /(^|[^A-Za-z])[wW]\s+\S/.test(unquote(r)))
}

/**
 * Redirige la salida normal (`>`, `>>`, `1>`, `&>`, `&>>`) a un fichero de verdad: no a /dev/null,
 * /dev/stdout… (NOT_FILES) ni a una sustitución de procesos (`>(…)`).
 */
function writesFile(t: string[]): boolean {
  let inTest = false
  let inMath = 0
  for (let i = 0; i < t.length; i++) {
    const r = t[i] ?? ''
    // Dentro de `[[ … ]]` y de `(( … ))`/`$(( … ))`, `>` compara: no redirige.
    if (r === '[[') inTest = true
    if (r === ']]') inTest = false
    inMath += (r.match(/\(\(/g)?.length ?? 0) - (r.match(/\)\)/g)?.length ?? 0)
    if (inTest || inMath > 0 || /\)\)/.test(r)) continue
    const m = r.match(/^[1&]?>>?(.*)$/)
    if (!m) continue
    const target = m[1] || t[i + 1] || ''
    if (!target.startsWith('&') && !target.startsWith('(') && !NOT_FILES.test(target)) return true
  }
  return false
}

/** Destinos de una redirección que no son ficheros: /dev/null, la salida o el terminal, un descriptor. */
const NOT_FILES = /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/

function firstWord(rest: string[]): string {
  return rest.find(r => !r.startsWith('-')) ?? ''
}

function classifyRunner(runner: string, rest: string[]): Classified {
  const verb = rest[0] ?? ''
  const byVerb = CATEGORIES.find(c => c.runnerVerbs?.includes(verb))
  if (byVerb) return { category: byVerb.id, sub: `${runner} ${verb}` }
  return classifyName(verb, rest.slice(1), runner)
}

function nameMatches(c: CategoryDef, name: string): boolean {
  return (c.commands?.includes(name) ?? false) || (c.prefixes?.some(p => name.startsWith(p)) ?? false)
}

/**
 * Por la tabla: la primera categoría (por prioridad) que reconoce el nombre; o la de su suborden
 * si el comando no tiene categoría o es un linter (`ruff format` es format, `prisma format` sigue en db).
 */
function classifyName(name: string, rest: string[], runner?: string): Classified {
  const byName = name ? CATEGORIES.find(c => nameMatches(c, name)) : undefined
  const bySub = CATEGORIES.find(c => c.subcommands?.includes(rest[0] ?? ''))
  const c = bySub && (!byName || byName.id === 'lint') ? bySub : byName
  if (!c) return { category: 'other', sub: (runner ? `${runner} ${name}` : name) || '(empty)' }
  if (c === byName && VERB_COMMANDS.has(name)) return { category: c.id, sub: `${name} ${firstWord(rest)}`.trim() }
  return { category: c.id, sub: runner ? `${runner} ${name}` : name }
}

/** Un nombre de comando barato: de CHEAP o de los que solo leen. */
function isCheapName(name: string): boolean {
  return CHEAP.has(name) || (READ.commands?.includes(name) ?? false)
}

/** Un segmento barato: por la primera palabra de su detalle (`mkdir`, `echo`, `grep`…). */
function isCheap(c: Classified): boolean {
  return isCheapName(c.sub.split(' ')[0] ?? '')
}

/**
 * Clasifica un comando: gana el segmento que más cuesta. La prioridad de la tabla es esa medida
 * (gate, tests, db, types, lint, format, deps/build, gh, git, python, y después escribir, leer y
 * otros). Con la misma prioridad, lo barato (CHEAP) pierde ante lo demás; si siguen empatados, el
 * primero en aparecer (lo que el usuario pidió primero suele ser lo principal). Escribir solo gana si
 * lo único que hace la cadena es escribir: si todo lo que escribe es barato (`mkdir`, `echo > f`) y
 * hay otro comando caro (`./build.sh`), gana ese. Solo se lee su principio (commandHead).
 */
export function classifyBash(full: string, rules: CategoryRules = categoryRules()): Classified {
  const command = commandHead(full)
  const found = segments(command)
    .map(s => classifyTokens(invocation(s), rules))
    .filter((c): c is Classified => c !== undefined)
  if (found.length === 0) return { category: 'other', sub: base(unwrap(command)[0] ?? 'bash') }
  // Lectura solo si todo lo que hace es leer (o ruido: cd, echo…): `cat f | tee out` escribe.
  const other = found.find(c => c.category === 'other')
  if (other && found.every(c => c.category === 'read' || c.category === 'other')) return other
  const rank = (c: Classified) => categoryDef(c.category).priority * 2 + (isCheap(c) ? 1 : 0)
  const top = [...found].sort((a, b) => rank(a) - rank(b))[0] ?? { category: 'other', sub: 'bash' }
  const costly = found.find(c => c.category === 'other' && !isCheap(c))
  const onlyCheapWrites = found.every(c => c.category !== 'writing' || isCheap(c))
  return top.category === 'writing' && onlyCheapWrites && costly ? costly : top
}
