// Contadores en memoria. Un "loop" es el agente principal o un subagente.

import type { Category } from './classify'

export type Bucket = { ms: number; calls: number }
export type Phase = 'waiting' | 'thinking' | 'writing' | 'toolArgs'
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
  startedAt: number
  phases: Record<Phase, Bucket>
  /** Clave: nombre de herramienta, o `bash:<categoría>:<sub>`. */
  tools: Map<string, Bucket>
}

export type Stats = {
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
    l = { id, status: 'running', lifeMs: 0, startedAt: now, phases: emptyPhases(), tools: new Map() }
    s.loops.set(id, l)
  }
  return l
}

/** Nombre legible: name, si no descripción, si no tipo + primeras palabras del prompt. */
export function labelOf(l: LoopStats): string {
  if (l.id === MAIN) return 'main'
  const type = l.type || 'agente'
  const wt = l.isWorktree ? ' (wt)' : ''
  const what = l.name ?? l.description ?? l.promptHead ?? l.id.slice(0, 7)
  return `${type}${wt} · ${what}`
}

/** «claude-sonnet-5-5[1m]» → «sonnet 5.5»; un alias («haiku») queda tal cual. */
export function shortModel(model: string): string {
  const m = model.toLowerCase().match(/(opus|sonnet|haiku|fable)[-_ ]?(\d+)?(?:[-.](\d+))?/)
  if (!m) return model
  const [, fam, major, minor] = m
  return major ? `${fam} ${major}${minor ? `.${minor}` : ''}` : (fam ?? model)
}

export function modelTag(l: LoopStats): string | undefined {
  if (!l.model) return undefined
  return l.effort ? `${shortModel(l.model)} · ${l.effort}` : shortModel(l.model)
}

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

/** Tiempo de vida de un loop, contando el turno en curso. */
export function lifeOf(l: LoopStats, now: number): number {
  return l.lifeMs + (l.turnStartedAt !== undefined ? now - l.turnStartedAt : 0)
}
