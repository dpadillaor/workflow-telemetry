// Contadores en memoria. Un "loop" es el agente principal o un subagente.
// Cómo se llama cada uno en pantalla está en names.ts.

import { newCallRecord } from './calls'
import type { CallRecord } from './calls'

/**
 * `maxMs` y `wallMs`: en una herramienta, la llamada más lenta y la suma de lo que tardó cada una
 * (pared, sin la cola del semáforo). `ms` reparte el tiempo entre las llamadas en paralelo; la
 * media de una llamada es `wallMs / calls`. Dos números por clave, así que la memoria sigue acotada.
 */
export type Bucket = { ms: number; calls: number; maxMs?: number; wallMs?: number }
/** `fileWrite`: Claude generando el contenido de un Edit/Write (escribir ficheros). */
/** `pythonWrite`: Claude generando un comando que ejecuta Python (un script que hace de editor). */
export type Phase = 'waiting' | 'thinking' | 'writing' | 'toolArgs' | 'fileWrite' | 'pythonWrite'
export type LoopStatus = 'running' | 'done' | 'failed'
/**
 * La fase del modelo en curso (aún sin sumar) y desde cuándo. `closed`: el turno acabó sin que el
 * paso cerrara su fase; ya se sumó y no debe crecer ni sumarse otra vez. `tool`: en `fileWrite`, la
 * herramienta (Edit, Write…) cuyo contenido se está generando, si ya se sabe.
 */
export type OpenPhase = { phase: Phase; since: number; closed?: boolean; tool?: string }

/** La generación de una llamada que aún no se ejecutó: la clave de su herramienta y lo que tardó. */
export type Generated = { key: string; ms: number }

export type LoopStats = {
  id: string
  /** Quién lo lanzó; ausente en main y en los hijos directos de main. */
  parentId?: string
  type?: string
  name?: string
  description?: string
  /** Primeras palabras del prompt, para cuando no hay descripción. */
  promptHead?: string
  isWorktree?: boolean
  /** El último modelo con el que hizo una petición, y su esfuerzo. */
  model?: string
  effort?: string
  status: LoopStatus
  /** Suma de sus turnos (turn.start → turn.complete). */
  lifeMs: number
  turnStartedAt?: number
  /** Esperando a subagentes: no es trabajo suyo, su cronómetro se pausa. */
  waiting: number
  waitStartedAt?: number
  /**
   * Esperando a que contestes (AskUserQuestion o un diálogo de permiso): tampoco es trabajo,
   * su cronómetro se pausa. Cuenta las esperas abiertas: la pausa acaba cuando no queda ninguna.
   */
  asking: number
  askStartedAt?: number
  /** En la cola del semáforo: tampoco es trabajo, su cronómetro se pausa (puede haber varios Bash a la vez). */
  queuing: number
  queueStartedAt?: number
  /** Unión de todas las pausas: lo que se resta a su vida. */
  pausedSince?: number
  pausedMs: number
  /** Herramientas en marcha (clave por ficha): el tiempo de pared se reparte entre ellas. */
  inFlight: Map<number, string>
  flightSeq: number
  /** Hasta cuándo está repartido el tiempo de las herramientas en marcha. */
  flightAt: number
  phases: Record<Phase, Bucket>
  /** La fase del paso en marcha, que se suma al cerrarse; el árbol cuenta lo que lleva hasta ahora. */
  openPhase?: OpenPhase
  /** Clave: `toolKey` de categories.ts (nombre de herramienta, o `bash:<categoría>:<sub>`). */
  tools: Map<string, Bucket>
  /**
   * Generaciones (`fileWrite`) de llamadas que aún no se ejecutaron, por tool_use_id. Su tiempo está
   * en `phases.fileWrite`; al ejecutarse pasa a su herramienta (takeGeneration). Las que no llegan a
   * ejecutarse (denegadas, canceladas) se olvidan en el paso siguiente y su tiempo se queda en la fase.
   */
  generated: Map<string, Generated>
  /** Contexto actual: la entrada de su última petición (sin caché + escrita + leída de la caché). */
  contextTokens?: number
  /** Salida total: la suma de lo que generaron sus peticiones. Ausente sin datos. */
  outputTokens?: number
  /** Peticiones al modelo que llegaron a dar respuesta (trozo `stop` o resultado). */
  requests: number
  /** De ellas, las que trajeron razonamiento (al menos un trozo `thinking`, aunque vacío). */
  reasoned: number
  /** Tiempo total en la cola del semáforo (la unión de sus esperas), sin la que está en curso. */
  queuedMs: number
}

/** Los tokens de una petición, tal como los da la API (ModelUsage). */
export type RequestUsage = {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
}

export type Stats = {
  /** Título de la sesión (/rename o el que pone Claude Code): el nombre de main. */
  title?: string
  loops: Map<string, LoopStats>
  /** Las llamadas de la sesión: las últimas y las más lentas (calls.ts). Un /clear las vacía. */
  calls: CallRecord
}

export const MAIN = 'main'

const emptyPhases = (): Record<Phase, Bucket> => ({
  waiting: { ms: 0, calls: 0 },
  thinking: { ms: 0, calls: 0 },
  writing: { ms: 0, calls: 0 },
  toolArgs: { ms: 0, calls: 0 },
  fileWrite: { ms: 0, calls: 0 },
  pythonWrite: { ms: 0, calls: 0 },
})

export function newStats(now: number): Stats {
  const s: Stats = { loops: new Map(), calls: newCallRecord() }
  loopOf(s, undefined, now)
  return s
}

export function loopOf(s: Stats, agentId: string | undefined, now = 0): LoopStats {
  const id = agentId ?? MAIN
  let l = s.loops.get(id)
  if (!l) {
    l = {
      id, status: 'running', lifeMs: 0, waiting: 0, asking: 0, queuing: 0, pausedMs: 0,
      inFlight: new Map(), flightSeq: 0, flightAt: now, phases: emptyPhases(), tools: new Map(), generated: new Map(),
      requests: 0, reasoned: 0, queuedMs: 0,
    }
    s.loops.set(id, l)
  }
  return l
}

export function add(b: Map<string, Bucket>, key: string, ms: number, calls = 1): void {
  const cur = b.get(key) ?? { ms: 0, calls: 0 }
  cur.ms += ms
  cur.calls += calls
  b.set(key, cur)
}

/** Una petición del agente terminó: su entrada es ahora su contexto y su salida se suma. */
export function addUsage(l: LoopStats, u: RequestUsage): void {
  l.contextTokens = u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens
  l.outputTokens = (l.outputTokens ?? 0) + u.output_tokens
}

export function addPhase(l: LoopStats, phase: Phase, ms: number, calls = 0): void {
  l.phases[phase].ms += ms
  l.phases[phase].calls += calls
}

/** Tiempo de vida de un loop, contando el turno en curso y sin sus pausas. */
export function lifeOf(l: LoopStats, now: number): number {
  const turn = l.turnStartedAt !== undefined ? now - l.turnStartedAt : 0
  const paused = l.pausedMs + (l.pausedSince !== undefined ? now - l.pausedSince : 0)
  return Math.max(0, l.lifeMs + turn - paused)
}

/** Si su cronómetro está parado: espera a un subagente, a que contestes o a un lock. */
export function isPaused(l: LoopStats): boolean {
  return l.waitStartedAt !== undefined || l.askStartedAt !== undefined || l.queueStartedAt !== undefined
}

/** Si algún reloj del panel avanza: un turno en marcha, o una pausa que muestra cuánto lleva. */
export function isLive(s: Stats): boolean {
  for (const l of s.loops.values()) {
    if (l.turnStartedAt !== undefined || isPaused(l) || (l.openPhase && !l.openPhase.closed) || l.inFlight.size > 0) return true
  }
  return false
}

/**
 * Al acabar el turno, una fase que sigue abierta (el engine abandonó el paso sin cerrarlo) se suma
 * hasta `now` y se marca cerrada: deja de crecer, y si el paso la cierra después no se suma dos veces.
 */
export function closeOpenPhase(l: LoopStats, now: number): void {
  const open = l.openPhase
  if (!open || open.closed) return
  addPhase(l, open.phase, Math.max(0, now - open.since), open.phase === 'waiting' ? 0 : 1)
  open.closed = true
}

/**
 * Antes de cambiar una pausa: reparte lo que llevan las herramientas en marcha.
 * Después: la pausa total es la unión de las pausas (si se solapan, no se resta dos veces).
 */
function pause(l: LoopStats, now: number, change: () => void): void {
  settleFlight(l, now)
  change()
  if (isPaused(l)) l.pausedSince ??= now
  else if (l.pausedSince !== undefined) {
    l.pausedMs += now - l.pausedSince
    l.pausedSince = undefined
  }
}

/** Empieza o termina una espera a que contestes (una pregunta o un permiso; puede haber varias a la vez). */
export function askFor(l: LoopStats, now: number, isStart: boolean): void {
  pause(l, now, () => {
    if (isStart) {
      if (l.asking++ === 0) l.askStartedAt = now
      return
    }
    l.asking = Math.max(0, l.asking - 1)
    if (l.asking === 0) l.askStartedAt = undefined
  })
}

/** Empieza o termina una espera a un subagente (puede haber varias a la vez). */
export function waitFor(l: LoopStats, now: number, isStart: boolean): void {
  pause(l, now, () => {
    if (isStart) {
      if (l.waiting++ === 0) l.waitStartedAt = now
      return
    }
    l.waiting = Math.max(0, l.waiting - 1)
    if (l.waiting === 0) l.waitStartedAt = undefined
  })
}

/** Tiempo total en la cola del semáforo hasta `now`, contando la espera en curso. */
export function queuedAt(l: LoopStats, now: number): number {
  return l.queuedMs + (l.queueStartedAt !== undefined ? Math.max(0, now - l.queueStartedAt) : 0)
}

/** Una petición al modelo dio respuesta; `isReasoned` si trajo razonamiento. */
export function countRequest(l: LoopStats, isReasoned: boolean): void {
  l.requests++
  if (isReasoned) l.reasoned++
}

/** Empieza o termina una espera en la cola del semáforo (puede haber varias a la vez). */
export function queueFor(l: LoopStats, now: number, isStart: boolean): void {
  pause(l, now, () => {
    if (isStart) {
      if (l.queuing++ === 0) l.queueStartedAt = now
      return
    }
    l.queuing = Math.max(0, l.queuing - 1)
    if (l.queuing === 0 && l.queueStartedAt !== undefined) {
      l.queuedMs += now - l.queueStartedAt
      l.queueStartedAt = undefined
    }
  })
}

/**
 * Reparte el tiempo de pared desde la última vez entre las herramientas en marcha:
 * con n a la vez, cada una se lleva dt/n, así suman el tiempo real y no n veces más.
 * Mientras el agente está en pausa no se reparte nada: ese tiempo no es suyo.
 */
function settleFlight(l: LoopStats, now: number): void {
  // Nunca hacia atrás: un instante anterior ya está repartido.
  const dt = now - l.flightAt
  if (dt <= 0) return
  l.flightAt = now
  if (l.inFlight.size === 0 || isPaused(l)) return
  const share = dt / l.inFlight.size
  for (const key of l.inFlight.values()) add(l.tools, key, share, 0)
}

/**
 * Las fases del agente contando la abierta hasta `now`, sin tocar sus contadores: lo que
 * sumaría si se cerrara ahora.
 */
export function phasesAt(l: LoopStats, now: number): Record<Phase, Bucket> {
  const open = l.openPhase
  if (!open || open.closed || now <= open.since) return l.phases
  const b = l.phases[open.phase]
  return { ...l.phases, [open.phase]: { ms: b.ms + (now - open.since), calls: b.calls } }
}

/**
 * Las herramientas del agente con el tramo en marcha ya repartido hasta `now` (dt/n entre las que
 * están en vuelo, nada si está en pausa), sin tocar sus contadores: lo que daría `settleFlight`.
 */
export function toolsAt(l: LoopStats, now: number): ReadonlyMap<string, Bucket> {
  const dt = now - l.flightAt
  if (dt <= 0 || l.inFlight.size === 0 || isPaused(l)) return l.tools
  const out = new Map([...l.tools].map(([k, b]) => [k, { ...b }]))
  const share = dt / l.inFlight.size
  for (const key of l.inFlight.values()) add(out, key, share, 0)
  return out
}

/** Una herramienta empieza a ejecutarse; devuelve su ficha para `toolEnd`. */
export function toolStart(l: LoopStats, key: string, now: number): number {
  settleFlight(l, now)
  const id = ++l.flightSeq
  l.inFlight.set(id, key)
  return id
}

/** Anota la duración de pared de una llamada en su clave: la suma (para la media) y la más lenta. */
export function noteCall(tools: Map<string, Bucket>, key: string, ms: number): void {
  const b = tools.get(key)
  if (!b) return
  b.wallMs = (b.wallMs ?? 0) + ms
  if (ms > (b.maxMs ?? 0)) b.maxMs = ms
}

/** Una herramienta acaba: se lleva su parte del último tramo y cuenta una llamada. */
export function toolEnd(l: LoopStats, id: number, now: number): void {
  settleFlight(l, now)
  const key = l.inFlight.get(id)
  if (key === undefined) return
  l.inFlight.delete(id)
  add(l.tools, key, 0, 1)
}

/** Se generaron los argumentos de la llamada `id` (de la herramienta `key`): se apunta hasta que se ejecute. */
export function noteGeneration(l: LoopStats, id: string, key: string, ms: number): void {
  if (ms > 0) l.generated.set(id, { key, ms })
}

/**
 * La llamada `id` se ejecuta con la clave `key`: su generación pasa de `phases.fileWrite` a la línea de
 * su herramienta (mismo total del agente). Devuelve lo que tardó en generarse (0 si no se apuntó).
 * `isSameCategory`: si la herramienta suma en la misma categoría que la fase; si no, nada se mueve,
 * así los totales por categoría no cambian.
 */
export function takeGeneration(l: LoopStats, id: string | undefined, key: string, isSameCategory: boolean): number {
  const g = id === undefined ? undefined : l.generated.get(id)
  if (!g || id === undefined) return 0
  l.generated.delete(id)
  if (!isSameCategory) return 0
  const phase = l.phases.fileWrite
  const ms = Math.min(g.ms, phase.ms)
  phase.ms -= ms
  phase.calls = Math.max(0, phase.calls - 1)
  add(l.tools, key, ms, 0)
  return ms
}

/** Empieza otro paso o acaba el turno: las generaciones que no se ejecutaron se quedan en su fase. */
export function dropGenerations(l: LoopStats): void {
  l.generated.clear()
}

/**
 * Lo generado a la hora `now` que ya se sabe de qué herramienta es: lo apuntado sin ejecutar y la
 * generación abierta de un Edit/Write. Para que el panel lo enseñe ya en la línea de su herramienta.
 */
export function generationAt(l: LoopStats, now: number): Generated[] {
  const out = [...l.generated.values()]
  const open = l.openPhase
  if (open && !open.closed && open.phase === 'fileWrite' && open.tool && now > open.since) out.push({ key: open.tool, ms: now - open.since })
  return out
}
