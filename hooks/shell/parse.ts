// Lectura de una línea de shell: segmentos, palabras y envoltorios.
// La comparten el clasificador de tiempos y los grupos del semáforo.

/** Gestores de paquetes que ejecutan scripts (`pnpm test`). */
export const RUNNERS: ReadonlySet<string> = new Set(['pnpm', 'npm', 'yarn', 'bun'])

/** Un heredoc cerrado: su apertura, su palabra, el resto de la línea y el cuerpo hasta la palabra. */
const HEREDOC = /(<<-?\s*['"]?(\w+)['"]?)([^\n]*)\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g

/** Quita el cuerpo de los heredocs (`<<'EOF' … EOF`): es texto o un script, no comandos. */
export function stripHeredocs(command: string): string {
  return command.replace(HEREDOC, '$1$3')
}

/** Lo que se lee como mucho de un comando para clasificarlo o buscar su lock (ver commandHead). */
export const COMMAND_HEAD_MAX = 8_000

/**
 * El principio de un comando: sus primeros COMMAND_HEAD_MAX caracteres. Con miles de tuberías leerlo
 * entero se nota (15–45 ms con 8.000); lo que decide la categoría o el lock va casi siempre al
 * principio, así que un comando enorme no pierde ninguno de los dos si el comando que los decide
 * empieza antes del corte. Un heredoc que el corte deja sin cerrar se quita desde su línea: su
 * cuerpo no son comandos.
 */
export function commandHead(command: string): string {
  if (command.length <= COMMAND_HEAD_MAX) return command
  // Los heredocs cerrados se quitan del comando ENTERO antes de cortar (es lineal), y se marcan (\0)
  // para no confundirlos con uno abierto: así lo que va detrás de un heredoc largo (`cat > f <<EOF
  // …13k… EOF && pnpm install`) sigue dentro del corte y no pierde su categoría ni su lock.
  const head = command.replace(HEREDOC, (_m, open: string, _w: string, rest: string) => `${open}${rest}\0`).slice(0, COMMAND_HEAD_MAX)
  const unclosed = /<<-?\s*['"]?\w+['"]?[^\n\0]*\n/.exec(head)
  return (unclosed ? head.slice(0, unclosed.index + unclosed[0].length - 1) : head).replaceAll('\0', '')
}

/**
 * Parte el comando en segmentos por `&&`, `||`, `;`, `|` y saltos de línea,
 * salvo dentro de comillas simples o dobles (`git commit -m "a; b"` es uno solo).
 * Los comentarios (`# …` al inicio de una palabra, fuera de comillas) se quitan antes.
 * Si queda una comilla sin cerrar (`echo it's && …`), se parte como antes, sin mirar comillas.
 */
export function segments(command: string): string[] {
  const text = stripHeredocs(command)
  const parts = splitQuoted(text) ?? text.split(/&&|\|\||;|\||\n/)
  return parts.map(s => s.trim()).filter(Boolean)
}

/** Separadores tras los que empieza una palabra (y por tanto puede empezar un comentario). */
const WORD_START = /[\s;&|()]/

/** Parte respetando comillas y quitando comentarios; undefined si una comilla queda abierta. */
export function splitQuoted(text: string): string[] | undefined {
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

/** Las palabras de un segmento; una cadena entre comillas es una sola (con sus comillas). */
export function tokens(segment: string): string[] {
  return segment.match(/"[^"]*"|'[^']*'|\S+/g) ?? []
}

/** Quita las comillas que rodean una palabra entera. */
export function unquote(t: string): string {
  return /^(["']).*\1$/s.test(t) ? t.slice(1, -1) : t
}

/** El nombre de un ejecutable sin carpeta: `./scripts/check.sh` → `check.sh`. */
export function base(path: string): string {
  return path.replace(/^\.\//, '').split('/').pop() ?? path
}

/** Envoltorios que se saltan delante del comando, por su nombre sin carpeta (`/usr/bin/time` es `time`). */
const PREFIX_WRAPPERS: ReadonlySet<string> = new Set(['env', 'time', 'command'])
/**
 * Palabras de la shell que abren un segmento antes del comando: `for …; do pnpm test; done` deja el
 * segmento `do pnpm test`, y el comando es `pnpm test`.
 */
const SHELL_KEYWORDS: ReadonlySet<string> = new Set(['do', 'then', 'else', 'elif', 'if', 'while', 'until', '!'])
/** Opciones de `time` que llevan su valor en la palabra siguiente: `-f FMT`, `-o FICHERO`. */
const TIME_VALUE_FLAGS: ReadonlySet<string> = new Set(['-f', '--format', '-o', '--output'])

/** Las opciones de `time` desde `from` (`-f "WALL %e"`, `-o f`, `-a`, `-p`, `-v`, `--format=…`, `--`): dónde acaban. */
function skipTimeFlags(t: string[], from: number): number {
  let i = from
  while (i < t.length && (t[i] ?? '').startsWith('-')) {
    const flag = t[i] ?? ''
    if (flag === '--') return i + 1
    i += TIME_VALUE_FLAGS.has(flag) ? 2 : 1
  }
  return i
}

/** Opciones de `env` que llevan su valor en la palabra siguiente: `-u NOMBRE`, `-C CARPETA`. */
const ENV_VALUE_FLAGS: ReadonlySet<string> = new Set(['-u', '--unset', '-C', '--chdir'])
/** `-S`/`--split-string`: su valor es una línea que `env` reparte en palabras (`env -S "pnpm install"`). */
const ENV_SPLIT = /^(?:-S|--split-string)(?:=?(.+))?$/

/**
 * El valor de `-S` que empieza en la palabra `at`. Una comilla pegada (`--split-string="a b"`) parte el
 * valor en varias palabras: se unen hasta la que la cierra. Sin cierre, no hay valor (no se adivina).
 */
function splitValue(t: string[], at: number, first: string | undefined): { text: string; next: number } | undefined {
  if (first === undefined) return undefined
  const q = /["']/.exec(first)?.[0]
  if (q === undefined || first.split(q).length % 2 === 1) return { text: first, next: at + 1 }
  let text = first
  for (let j = at + 1; j < t.length; j++) {
    text += ` ${t[j] ?? ''}`
    if ((t[j] ?? '').includes(q)) return { text: text.replace(/^([^"']*)["']/, '$1').replace(/["']$/, ''), next: j + 1 }
  }
  return undefined
}

/**
 * Las opciones de `env` desde `from` (`-i`, `-0`, `-u NOMBRE`, `--unset=NOMBRE`, `-C CARPETA`,
 * `--chdir=CARPETA`, `--`). Con `-S`, su valor se reparte en palabras y ocupa su sitio, como hace `env`:
 * por eso devuelve las palabras (quizá otras) y dónde sigue el comando.
 */
function skipEnvFlags(t: string[], from: number): { t: string[]; at: number } {
  let i = from
  while (i < t.length && (t[i] ?? '').startsWith('-')) {
    const flag = t[i] ?? ''
    if (flag === '--') return { t, at: i + 1 }
    const split = ENV_SPLIT.exec(flag)
    if (split) {
      // El valor pegado (`-S…`, `--split-string=…`) o la palabra siguiente; sin valor, se deja como está.
      const from = split[1] === undefined ? i + 1 : i
      const value = splitValue(t, from, split[1] ?? t[i + 1])
      if (value === undefined) return { t, at: i }
      return { t: [...t.slice(0, i), ...tokens(unquote(value.text)), ...t.slice(value.next)], at: i }
    }
    i += ENV_VALUE_FLAGS.has(flag) ? 2 : 1
  }
  return { t, at: i }
}

/**
 * Quita lo que va delante del comando: palabras de la shell (`do`, `then`…), variables (`FOO=1`) y
 * envoltorios como `env` y `time` (con sus opciones) o `command`, por su nombre sin carpeta.
 */
function skipEnv(words: string[]): string[] {
  let t = words
  let i = 0
  while (i < t.length) {
    const x = t[i] ?? ''
    const name = base(x)
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(x) || SHELL_KEYWORDS.has(x)) i++
    else if (name === 'time') i = skipTimeFlags(t, i + 1)
    else if (name === 'env') ({ t, at: i } = skipEnvFlags(t, i + 1))
    else if (PREFIX_WRAPPERS.has(name)) i++
    else break
  }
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

/**
 * Un segmento ya sin envoltorios: sus palabras y si es un script de paquete
 * (`pnpm run verify` → `verify`, que ya no lleva delante el gestor que lo lanzó).
 */
export type Invocation = { words: string[]; isScript: boolean }

/** Quita envoltorios (`pnpm exec`, `npx`, `uv run`, `corepack`, variables, `bash x.sh`) y devuelve [ejecutable, ...args]. */
export function unwrap(segment: string): string[] {
  return invocation(segment).words
}

/** Como `unwrap`, pero recuerda si un gestor de paquetes lanzó el script con `run`. */
export function invocation(segment: string): Invocation {
  let t = skipEnv(tokens(segment))
  let isScript = false
  for (let guard = 0; guard < 6 && t.length > 0; guard++) {
    const head = t[0] ?? ''
    if (head === 'corepack' || head === 'npx' || head === 'bunx' || head === 'pnpx') t = t.slice(1)
    else if (head === 'uv' && t[1] === 'run') t = t.slice(2)
    else if ((head === 'bash' || head === 'sh' || head === 'zsh') && t[1] && !t[1].startsWith('-')) t = t.slice(1)
    else if (RUNNERS.has(head)) {
      const i = skipRunnerFlags(t, 1)
      const verb = t[i]
      if (verb === 'exec' || verb === 'run' || verb === 'dlx' || verb === 'x') {
        isScript = verb === 'run'
        t = t.slice(skipRunnerFlags(t, i + 1))
      } else return { words: [head, ...t.slice(i)], isScript: false }
    } else break
  }
  return { words: t, isScript }
}
