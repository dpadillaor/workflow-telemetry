// Contadores en memoria. Un "loop" es el agente principal o un subagente.

import type { Category } from './classify'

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
  waitMs: number
  /**
   * Esperando a que contestes (AskUserQuestion o un diálogo de permiso): tampoco es trabajo,
   * su cronómetro se pausa. Cuenta las esperas abiertas: la pausa acaba cuando no queda ninguna.
   */
  asking: number
  askStartedAt?: number
  askMs: number
  /** En la cola del semáforo: tampoco es trabajo, su cronómetro se pausa (puede haber varios Bash a la vez). */
  queuing: number
  queueStartedAt?: number
  queueMs: number
  /** Unión de todas las pausas: lo que se resta a su vida. */
  pausedSince?: number
  pausedMs: number
  /** Herramientas en marcha (clave por ficha): el tiempo de pared se reparte entre ellas. */
  inFlight: Map<number, string>
  flightSeq: number
  /** Hasta cuándo está repartido el tiempo de las herramientas en marcha. */
  flightAt: number
  startedAt: number
  phases: Record<Phase, Bucket>
  /** Clave: nombre de herramienta, o `bash:<categoría>:<sub>`. */
  tools: Map<string, Bucket>
}

export type Stats = {
  /** Título de la sesión (/rename o el que pone Claude Code): el nombre de main. */
  title?: string
  startedAt: number
  loops: Map<string, LoopStats>
  approvals: Map<string, number>
  queued: Map<string, Bucket>
  lockTimeouts: number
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
  const s: Stats = { startedAt: now, loops: new Map(), approvals: new Map(), queued: new Map(), lockTimeouts: 0 }
  loopOf(s, undefined, now)
  return s
}

export function loopOf(s: Stats, agentId: string | undefined, now = 0): LoopStats {
  const id = agentId ?? MAIN
  let l = s.loops.get(id)
  if (!l) {
    l = {
      id, status: 'running', lifeMs: 0, waiting: 0, waitMs: 0, asking: 0, askMs: 0, queuing: 0, queueMs: 0, pausedMs: 0,
      inFlight: new Map(), flightSeq: 0, flightAt: now, startedAt: now, phases: emptyPhases(), tools: new Map(),
    }
    s.loops.set(id, l)
  }
  return l
}

/** Nombre de un agente: el título de la sesión en main; en un subagente su name, descripción o el inicio del prompt. */
export function nameOf(l: LoopStats, title?: string): string {
  if (l.id === MAIN) return title || 'main'
  return l.name ?? l.description ?? l.promptHead ?? l.id.slice(0, 7)
}

/** Qué clase de subagente es («general-purpose · wt»); nada en main. */
export function kindOf(l: LoopStats): string {
  if (l.id === MAIN) return ''
  return `${l.type || 'agent'}${l.isWorktree ? ' · wt' : ''}`
}

/** Nombre y tipo en una línea, para avisos (cola del semáforo). */
export function labelOf(l: LoopStats): string {
  const kind = kindOf(l)
  return kind ? `${nameOf(l)} (${kind})` : nameOf(l)
}

/** «claude-sonnet-5-5[1m]» → «sonnet 5.5»; un alias («haiku») queda tal cual. */
export function shortModel(model: string): string {
  const m = model.toLowerCase().match(/(opus|sonnet|haiku|fable)[-_ ]?(\d+)?(?:[-.](\d+))?/)
  if (!m) return model
  const [, fam, major, minor] = m
  return major ? `${fam} ${major}${minor ? `.${minor}` : ''}` : (fam ?? model)
}

const FAMILY: Record<string, string> = { opus: 'Opu', sonnet: 'Son', haiku: 'Hak', fable: 'Fab' }
const EFFORT: Record<string, string> = { low: 'Low', medium: 'Med', high: 'High', xhigh: 'XHi', max: 'Max' }

/** Etiqueta compacta para el panel: «sonnet 5.5» + medium → «Son-5.5-Med». */
export function modelTag(l: LoopStats): string | undefined {
  if (!l.model) return undefined
  const m = shortModel(l.model).match(/^(opus|sonnet|haiku|fable)(?: (.+))?$/)
  const name = m ? [FAMILY[m[1] ?? ''], m[2]].filter(Boolean).join('-') : shortModel(l.model)
  return l.effort ? `${name}-${EFFORT[l.effort] ?? l.effort}` : name
}

/** Herramientas que escriben ficheros: generar su contenido cuenta como escribir. */
export const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

export function promptHead(prompt: string): string {
  const words = prompt.replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ')
  return words.length < prompt.trim().length ? `${words}…` : words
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

export function toolKey(tool: string, bash?: { category: Category; sub: string }): string {
  return bash ? `bash:${bash.category}:${bash.sub}` : tool
}

export function count(m: Map<string, number>, key: string): void {
  m.set(key, (m.get(key) ?? 0) + 1)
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
    if (l.asking === 0 && l.askStartedAt !== undefined) {
      l.askMs += now - l.askStartedAt
      l.askStartedAt = undefined
    }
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
    if (l.waiting === 0 && l.waitStartedAt !== undefined) {
      l.waitMs += now - l.waitStartedAt
      l.waitStartedAt = undefined
    }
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
    if (l.queuing === 0 && l.queueStartedAt !== undefined) {
      l.queueMs += now - l.queueStartedAt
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
