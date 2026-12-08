// Lo que el panel dibuja, pestaña a pestaña. Se calcula al dibujar, y solo la pestaña que se ve.

import type { AgentFilter, CallRow, GroupsView, TelemetryView } from '../../types'
import { callsOf, latestCalls } from './calls'
import type { CallEntry } from './calls'
import { categoryDef } from './categories'
import { modelTag, nameOf } from './names'
import type { Stats } from './stats'
import { buildGroupsView, buildTree, flatten } from './tree'

export function buildView(s: Stats, now: number): TelemetryView {
  return { lines: flatten(buildTree(s, now)) }
}

/** Una llamada para pintar: el nombre y el modelo de su agente, y el emoji de su categoría. */
function rowOf(s: Stats, c: CallEntry): CallRow {
  const l = s.loops.get(c.agentId)
  const icon = c.category ? (categoryDef(c.category).label.split(' ')[0] ?? '') : ''
  return { at: c.at, agent: l ? nameOf(l, s.title) : c.agentId, model: l ? modelTag(l) : undefined, icon, label: c.label, ms: c.ms }
}

/**
 * El filtro por agente de Calls, Slowest y Groups: los agentes en orden de creación (main primero),
 * fijo para que la posición `(2/5)` y las flechas no salten mientras trabajan, y el elegido si aún
 * existe (si no, tras un /clear, todos).
 */
export function buildAgentFilter(s: Stats, agentId?: string): AgentFilter {
  const agents = [...s.loops.values()].map(l => ({ id: l.id, label: nameOf(l, s.title) }))
  return { agents, agentId: agentId !== undefined && s.loops.has(agentId) ? agentId : undefined }
}

/** Calls: las últimas llamadas de todos (o de `agentId`), la más reciente primero; como mucho `limit`. */
export function buildCalls(s: Stats, limit?: number, agentId?: string): CallRow[] {
  return latestCalls(callsOf(s.calls, agentId).log, limit).map(c => rowOf(s, c))
}

/** Cuántas llamadas guarda el registro de todos (o de `agentId`), para «… N more». */
export function callCount(s: Stats, agentId?: string): number {
  return callsOf(s.calls, agentId).log.items.length
}

/** Slowest: las más lentas de la sesión (o de `agentId`), de mayor a menor. */
export function buildSlowest(s: Stats, agentId?: string): CallRow[] {
  return callsOf(s.calls, agentId).slowest.map(c => rowOf(s, c))
}

/** Groups: cada categoría sumada de todos los agentes, con todas sus partes; o solo las de `agentId`. */
export function buildGroups(s: Stats, now: number, agentId?: string): GroupsView {
  return buildGroupsView(s, now, agentId !== undefined && s.loops.has(agentId) ? agentId : undefined)
}
