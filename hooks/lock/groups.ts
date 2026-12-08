// Qué comandos comparten un recurso (CPU, la base de datos, node_modules) y por tanto un lock.
// Por defecto solo las instalaciones (grupo `deps`); cada proyecto añade sus grupos en su
// `.claude/workflow-telemetry.json` (`locks`), que llegan aquí como datos.

import { INSTALL_VERBS } from '../shell/commands'
import { commandHead, segments, invocation } from '../shell/parse'
import { bestMatch, compilePatterns } from '../shell/patterns'
import type { CommandPattern } from '../shell/patterns'

/** Un grupo del semáforo: su nombre (va en el nombre del fichero del lock) y sus patrones. */
export type LockGroupRule = { name: string; patterns: readonly CommandPattern[] }
export type LockGroups = readonly LockGroupRule[]
/** Grupo → patrones, tal como se escriben en el fichero del proyecto. */
export type LockPatterns = Readonly<Record<string, readonly string[]>>

/** Los grupos de cualquier proyecto: instalar dependencias (`pnpm install` vale por npm, yarn y bun). */
export const DEFAULT_LOCKS: LockPatterns = { deps: INSTALL_VERBS.map(v => `pnpm ${v}`) }

const COMPILED = new WeakMap<LockPatterns, LockGroups>()

/**
 * Los grupos de un proyecto sumados a los de por defecto: primero los suyos, en su orden
 * (un grupo que ya existe suma sus patrones), luego los de por defecto que no nombra.
 */
export function lockGroups(project: LockPatterns = {}): LockGroups {
  let groups = COMPILED.get(project)
  if (!groups) {
    const names = [...new Set([...Object.keys(project), ...Object.keys(DEFAULT_LOCKS)])]
    // Solo claves propias: un grupo llamado `constructor` no debe leer lo heredado de Object.
    const own = (m: LockPatterns, name: string) => (Object.hasOwn(m, name) ? (m[name] ?? []) : [])
    groups = names.map(name => ({ name, patterns: compilePatterns([...own(project, name), ...own(DEFAULT_LOCKS, name)]) }))
    COMPILED.set(project, groups)
  }
  return groups
}

/**
 * El grupo de recurso compartido que usa un comando, si usa alguno: el primero que reconoce algún
 * segmento. Solo se lee su principio (commandHead), así el coste no crece con el comando.
 */
export function lockGroupOf(command: string, groups: LockGroups = lockGroups()): string | undefined {
  const invs = segments(commandHead(command)).map(invocation)
  return groups.find(g => invs.some(inv => bestMatch(g.patterns, inv)))?.name
}
