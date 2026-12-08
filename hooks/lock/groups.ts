// Qué comandos comparten un recurso (CPU, la base de datos, node_modules) y por tanto un lock.
// Los nombres salen de shell/commands.ts, la misma lista que usa el clasificador de tiempos.

import { DB_SCRIPTS, DB_VERBS, GATE_SCRIPTS, GATE_VERBS, INSTALL_VERBS } from '../shell/commands'
import { RUNNERS, base, segments, unwrap } from '../shell/parse'

export type LockGroup = 'quality-and-db' | 'deps'

const QUALITY_SCRIPTS: ReadonlySet<string> = new Set([...GATE_SCRIPTS, ...DB_SCRIPTS])
const QUALITY_VERBS: ReadonlySet<string> = new Set([...GATE_VERBS, ...DB_VERBS])

/** El grupo de recurso compartido que usa un comando, si usa alguno. */
export function lockGroupOf(command: string): LockGroup | undefined {
  let group: LockGroup | undefined
  for (const seg of segments(command)) {
    const t = unwrap(seg)
    const [head = '', verb = '', arg = ''] = t
    if (QUALITY_SCRIPTS.has(base(head))) return 'quality-and-db'
    // El verbo solo cuenta tras un gestor de paquetes: `rg verify src/` o `echo db:migrate` no.
    const isRunner = RUNNERS.has(head)
    if (QUALITY_VERBS.has(head) || (isRunner && QUALITY_VERBS.has(verb))) return 'quality-and-db'
    if ((head === 'prisma' && (verb === 'generate' || verb === 'migrate')) || (isRunner && verb === 'prisma' && arg === 'generate')) return 'quality-and-db'
    if (isRunner && INSTALL_VERBS.includes(verb)) group = 'deps'
  }
  return group
}
