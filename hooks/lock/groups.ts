// Qué comandos comparten un recurso (CPU, la base de datos, node_modules) y por tanto un lock.

import { RUNNERS, segments, unwrap } from '../shell/parse'

export type LockGroup = 'quality-and-db' | 'deps'

const QUALITY_AND_DB = [
  /(^|\/)check\.sh$/,
  /(^|\/)scratch-db\.sh$/,
  /(^|\/)db-reset\.sh$/,
]
const QUALITY_VERBS = new Set(['verify', 'db:migrate:check', 'db:generate', 'db:migrate', 'db:reset'])

/** El grupo de recurso compartido que usa un comando, si usa alguno. */
export function lockGroupOf(command: string): LockGroup | undefined {
  let group: LockGroup | undefined
  for (const seg of segments(command)) {
    const t = unwrap(seg)
    const [head = '', verb = '', arg = ''] = t
    if (QUALITY_AND_DB.some(re => re.test(head))) return 'quality-and-db'
    // El verbo solo cuenta tras un gestor de paquetes: `rg verify src/` o `echo db:migrate` no.
    const isRunner = RUNNERS.has(head)
    if (QUALITY_VERBS.has(head) || (isRunner && QUALITY_VERBS.has(verb))) return 'quality-and-db'
    if ((head === 'prisma' && (verb === 'generate' || verb === 'migrate')) || (isRunner && verb === 'prisma' && arg === 'generate')) return 'quality-and-db'
    if (isRunner && ['install', 'i', 'ci', 'add'].includes(verb)) group = 'deps'
  }
  return group
}
