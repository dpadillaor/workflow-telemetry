// Registro de llamadas de la sesión, de todos los agentes: las últimas CALL_LOG_SIZE en un único
// buffer circular, y las SLOWEST_SIZE más lentas en una lista ordenada. Lo rellena el tool.run que
// ya mide (un push y, como mucho, una inserción en 20); solo se lee al dibujar Calls o Slowest.

import type { CategoryId } from './categories'

/** Cuántas llamadas recientes se guardan (todas las de la sesión, de todos los agentes). */
export const CALL_LOG_SIZE = 200
/** Cuántas de las más lentas se guardan. */
export const SLOWEST_SIZE = 20
/** Largo máximo de la etiqueta de una llamada. */
export const CALL_LABEL_MAX = 120

export type CallEntry = {
  /** El agente que la hizo (`main` o el id del subagente). */
  agentId: string
  /** Inicio, en hora de reloj (ms desde la época). */
  at: number
  /** Duración de pared de esta llamada, sin su espera en la cola del semáforo. */
  ms: number
  /** Qué fue: el comando, la ruta del fichero o el nombre de la herramienta. */
  label: string
  category: CategoryId | undefined
}

/** `next`: dónde va la siguiente; lleno, es también la más antigua. */
export type CallLog = { items: CallEntry[]; next: number; size: number }
/** Lo que se guarda de las llamadas: las últimas y las más lentas (de mayor a menor). */
export type CallRecord = { log: CallLog; slowest: CallEntry[] }

export function newCallLog(size = CALL_LOG_SIZE): CallLog {
  return { items: [], next: 0, size }
}

export function newCallRecord(): CallRecord {
  return { log: newCallLog(), slowest: [] }
}

export function pushCall(log: CallLog, entry: CallEntry): void {
  if (log.items.length < log.size) log.items.push(entry)
  else log.items[log.next] = entry
  log.next = (log.next + 1) % log.size
}

/**
 * Mete una llamada entre las más lentas (de mayor a menor, como mucho `max`): si la lista está
 * llena y no es más lenta que la última, se descarta sin más trabajo.
 */
export function pushSlowest(list: CallEntry[], entry: CallEntry, max = SLOWEST_SIZE): void {
  if (list.length >= max && entry.ms <= (list[list.length - 1]?.ms ?? 0)) return
  let i = list.length
  while (i > 0 && (list[i - 1]?.ms ?? 0) < entry.ms) i--
  list.splice(i, 0, entry)
  if (list.length > max) list.pop()
}

/** Guarda una llamada: en el buffer y, si toca, entre las más lentas. */
export function recordCall(r: CallRecord, entry: CallEntry): void {
  pushCall(r.log, entry)
  pushSlowest(r.slowest, entry)
}

/** Las llamadas guardadas, de la más reciente a la más antigua; como mucho `limit`. */
export function latestCalls(log: CallLog, limit = log.items.length): CallEntry[] {
  const n = log.items.length
  const out: CallEntry[] = []
  for (let i = 1; i <= Math.min(n, limit); i++) out.push(log.items[(log.next - i + n * 2) % n] as CallEntry)
  return out
}

/** Herramientas cuya etiqueta es la ruta del fichero que tocan. */
const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'NotebookRead'])

/**
 * La etiqueta corta de una llamada, tal cual (como en la conversación): el comando de un Bash en
 * una línea, la ruta relativa al repo de un Read/Edit/Write (por el final), o el nombre de la
 * herramienta. Como mucho CALL_LABEL_MAX caracteres.
 */
export function callLabel(tool: string, input: { command?: unknown; file_path?: unknown; notebook_path?: unknown }, root: string | undefined): string {
  if (tool === 'Bash' && typeof input.command === 'string') {
    // Los espacios se normalizan solo en el principio: el resto del comando ni se mira (un blob de 50k).
    return input.command.slice(0, CALL_LABEL_MAX * 4).replace(/\s+/g, ' ').trim().slice(0, CALL_LABEL_MAX)
  }
  const path = input.file_path ?? input.notebook_path
  if (FILE_TOOLS.has(tool) && typeof path === 'string') {
    // Dentro de un worktree, relativa a ese worktree: `src/a.ts`, no `.claude/worktrees/x/src/a.ts`.
    const rel = root && path.startsWith(`${root}/`) ? path.slice(root.length + 1).replace(/^\.claude\/worktrees\/[^/]+\//, '') : path
    return rel.slice(-CALL_LABEL_MAX)
  }
  return tool.slice(0, CALL_LABEL_MAX)
}
