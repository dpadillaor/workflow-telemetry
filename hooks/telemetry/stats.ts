// Contadores en memoria. Un "loop" es el agente principal o un subagente.
// Cómo se llama cada uno en pantalla está en names.ts.

export type Bucket = { ms: number; calls: number }
/** `fileWrite`: Claude generando el contenido de un Edit/Write (escribir ficheros). */
/** `pythonWrite`: Claude generando un comando que ejecuta Python (un script que hace de editor). */
export type Phase = 'waiting' | 'thinking' | 'writing' | 'toolArgs' | 'fileWrite' | 'pythonWrite'
export type LoopStatus = 'running' | 'done' | 'failed'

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
  /** Clave: `toolKey` de categories.ts (nombre de herramienta, o `bash:<categoría>:<sub>`). */
  tools: Map<string, Bucket>
}

export type Stats = {
  /** Título de la sesión (/rename o el que pone Claude Code): el nombre de main. */
  title?: string
  loops: Map<string, LoopStats>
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
  const s: Stats = { loops: new Map() }
  loopOf(s, undefined, now)
  return s
}

export function loopOf(s: Stats, agentId: string | undefined, now = 0): LoopStats {
  const id = agentId ?? MAIN
  let l = s.loops.get(id)
  if (!l) {
    l = {
      id, status: 'running', lifeMs: 0, waiting: 0, asking: 0, queuing: 0, pausedMs: 0,
      inFlight: new Map(), flightSeq: 0, flightAt: now, phases: emptyPhases(), tools: new Map(),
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
  for (const l of s.loops.values()) if (l.turnStartedAt !== undefined || isPaused(l)) return true
  return false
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

/** Empieza o termina una espera en la cola del semáforo (puede haber varias a la vez). */
export function queueFor(l: LoopStats, now: number, isStart: boolean): void {
  pause(l, now, () => {
    if (isStart) {
      if (l.queuing++ === 0) l.queueStartedAt = now
      return
    }
    l.queuing = Math.max(0, l.queuing - 1)
    if (l.queuing === 0) l.queueStartedAt = undefined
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

/** Una herramienta empieza a ejecutarse; devuelve su ficha para `toolEnd`. */
export function toolStart(l: LoopStats, key: string, now: number): number {
  settleFlight(l, now)
  const id = ++l.flightSeq
  l.inFlight.set(id, key)
  return id
}

/** Una herramienta acaba: se lleva su parte del último tramo y cuenta una llamada. */
export function toolEnd(l: LoopStats, id: number, now: number): void {
  settleFlight(l, now)
  const key = l.inFlight.get(id)
  if (key === undefined) return
  l.inFlight.delete(id)
  add(l.tools, key, 0, 1)
}
