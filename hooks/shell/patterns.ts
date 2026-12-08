// Patrones de comando de un proyecto («scripts/check.sh», «pnpm verify», «pnpm db:*»): qué
// segmentos de una línea de shell reconocen. Los usan los grupos del semáforo y el clasificador.
//
// Reglas:
// - Un patrón es el principio de un comando, palabra a palabra: `prisma generate` reconoce
//   `prisma generate --schema x`. `*` vale cualquier texto dentro de una palabra (`db:*`).
// - Se compara con cada segmento (`a && b`, `a | b`, `a; b`) ya sin envoltorios (`npx`,
//   `pnpm exec`, `corepack`, `uv run`, variables de entorno, `bash x.sh`).
// - Si empieza por un gestor de paquetes (pnpm, npm, yarn, bun), da igual cuál y si lleva `run`:
//   `pnpm verify` reconoce `pnpm run verify`, `npm run verify`, `yarn verify`, `pnpm -s verify`;
//   y solo un script de paquete: `rg verify` o `echo verify` no.
// - Si no, reconoce también el comando lanzado por un gestor: `prisma generate` reconoce
//   `pnpm prisma generate` y `npx prisma generate`.
// - Si su primera palabra lleva `/`, es una ruta: `scripts/check.sh` reconoce `./scripts/check.sh`,
//   `bash scripts/check.sh` y `/home/x/repo/scripts/check.sh`, pero no `cat scripts/check.sh`.
//   Sin `/`, se compara el nombre sin carpeta: `check.sh` reconoce `./scripts/check.sh`.

import { RUNNERS, base, tokens, unquote } from './parse'
import type { Invocation } from './parse'

export type CommandPattern = {
  /** El patrón tal como se escribió. */
  text: string
  /** Si empezaba por un gestor de paquetes: entonces solo reconoce scripts de paquete. */
  isScript: boolean
  /** Si su primera palabra es una ruta (lleva `/`). */
  isPath: boolean
  words: readonly RegExp[]
}

/** Lo que reconoció un patrón: las palabras del comando que cubre, con el gestor delante si lo había. */
export type PatternMatch = { pattern: CommandPattern; words: readonly string[] }

/** Compila un patrón; undefined si está vacío. */
export function compilePattern(text: string): CommandPattern | undefined {
  let words = tokens(text).map(unquote)
  const isScript = RUNNERS.has(words[0] ?? '')
  if (isScript) words = words.slice(words[1] === 'run' ? 2 : 1)
  const [first = ''] = words
  if (!first) return undefined
  const isPath = first.includes('/')
  if (isPath) words = [first.replace(/^\.\//, ''), ...words.slice(1)]
  return { text, isScript, isPath, words: words.map(globOf) }
}

export function compilePatterns(texts: readonly string[]): CommandPattern[] {
  return texts.map(compilePattern).filter((p): p is CommandPattern => p !== undefined)
}

function globOf(word: string): RegExp {
  const escaped = word.split('*').map(s => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
  return new RegExp(`^${escaped}$`)
}

/** Si el patrón reconoce el segmento, las palabras que cubre; si no, undefined. */
export function matchPattern(p: CommandPattern, inv: Invocation): PatternMatch | undefined {
  const [head = '', ...rest] = inv.words
  const viaRunner = RUNNERS.has(head)
  // Un script de paquete: tras el gestor (`pnpm verify`) o lanzado con `run` (`pnpm run verify` → `verify`).
  if (p.isScript) {
    if (viaRunner) return covered(p, rest, head)
    return inv.isScript ? covered(p, inv.words) : undefined
  }
  return covered(p, inv.words) ?? (viaRunner ? covered(p, rest, head) : undefined)
}

function covered(p: CommandPattern, words: readonly string[], runner?: string): PatternMatch | undefined {
  if (words.length < p.words.length) return undefined
  for (let i = 0; i < p.words.length; i++) {
    const w = unquote(words[i] ?? '')
    const re = p.words[i] as RegExp
    const ok = i > 0 ? re.test(w) : p.isPath ? pathMatches(re, w) : re.test(base(w))
    if (!ok) return undefined
  }
  const own = [base(words[0] ?? ''), ...words.slice(1, p.words.length)]
  return { pattern: p, words: runner ? [runner, ...own] : own }
}

/** `scripts/check.sh` reconoce la ruta entera o su final tras una carpeta: `./scripts/check.sh`, `/x/scripts/check.sh`. */
function pathMatches(re: RegExp, word: string): boolean {
  const parts = word.replace(/^\.\//, '').split('/')
  for (let i = 0; i < parts.length; i++) if (re.test(parts.slice(i).join('/'))) return true
  return false
}

/** De varios patrones, el que reconoce más palabras del segmento. */
export function bestMatch(patterns: readonly CommandPattern[], inv: Invocation): PatternMatch | undefined {
  let best: PatternMatch | undefined
  for (const p of patterns) {
    const m = matchPattern(p, inv)
    if (m && (!best || m.pattern.words.length > best.pattern.words.length)) best = m
  }
  return best
}
