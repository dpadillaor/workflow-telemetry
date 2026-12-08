// Registro de llamadas de la sesión: las últimas CALL_LOG_SIZE de todos los agentes en un buffer
// circular y las SLOWEST_SIZE más lentas en una lista ordenada; y lo mismo de cada agente, más
// pequeño (AGENT_LOG_SIZE y SLOWEST_SIZE), para filtrar por agente sin que uno poco activo salga vacío
// porque los demás llenaron el buffer común. Las listas comparten las mismas entradas (referencias):
// como mucho CALL_LOG_SIZE + (AGENT_LOG_SIZE + SLOWEST_SIZE) × agentes llamadas en memoria (un agente
// que terminó se queda con DONE_LOG_SIZE recientes), y un /clear lo vacía todo. Lo rellena el tool.run que ya mide (dos push y como mucho dos inserciones
// en 20); solo se lee al dibujar Calls o Slowest.

import type { CategoryId } from './categories'

/** Cuántas llamadas recientes se guardan (todas las de la sesión, de todos los agentes). */
export const CALL_LOG_SIZE = 200
/** Cuántas llamadas recientes se guardan de cada agente: bastan para llenar el panel. */
export const AGENT_LOG_SIZE = 50
/** Cuántas de las más lentas se guardan (de todos, y de cada agente). */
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
/** Las últimas llamadas y las más lentas (de mayor a menor): de todos o de un agente. */
export type CallLists = { log: CallLog; slowest: CallEntry[] }
/** Lo que se guarda de las llamadas: las de todos y las de cada agente, por id. */
export type CallRecord = CallLists & { byAgent: Map<string, CallLists> }

export function newCallLog(size = CALL_LOG_SIZE): CallLog {
  return { items: [], next: 0, size }
}

export function newCallRecord(): CallRecord {
  return { log: newCallLog(), slowest: [], byAgent: new Map() }
}

/** Las listas de un agente (vacías si aún no hizo ninguna llamada), o las de todos sin `agentId`. */
export function callsOf(r: CallRecord, agentId?: string): CallLists {
  if (agentId === undefined) return r
  return r.byAgent.get(agentId) ?? { log: newCallLog(AGENT_LOG_SIZE), slowest: [] }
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

/** Guarda una llamada: en el buffer de todos y en el de su agente y, si toca, entre las más lentas de ambos. */
export function recordCall(r: CallRecord, entry: CallEntry): void {
  pushCall(r.log, entry)
  pushSlowest(r.slowest, entry)
  let own = r.byAgent.get(entry.agentId)
  if (!own) {
    own = { log: newCallLog(AGENT_LOG_SIZE), slowest: [] }
    r.byAgent.set(entry.agentId, own)
  }
  pushCall(own.log, entry)
  pushSlowest(own.slowest, entry)
}

/** Lo que se queda de las recientes de un agente que terminó (sus 20 más lentas se quedan enteras). */
export const DONE_LOG_SIZE = 20

/**
 * Un agente terminó: sus recientes se recortan a las DONE_LOG_SIZE últimas (en un buffer nuevo, que
 * puede volver a crecer si el agente sigue). Sus más lentas no se tocan.
 */
export function trimAgentCalls(r: CallRecord, agentId: string): void {
  const own = r.byAgent.get(agentId)
  if (!own || own.log.items.length <= DONE_LOG_SIZE) return
  const log = newCallLog(AGENT_LOG_SIZE)
  for (const c of latestCalls(own.log, DONE_LOG_SIZE).reverse()) pushCall(log, c)
  own.log = log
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
