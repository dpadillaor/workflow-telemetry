// Lo que el panel dibuja, pestaña a pestaña. Se calcula al dibujar, y solo la pestaña que se ve.

import type { CallRow, GroupsView, TelemetryView } from '../../types'
import { latestCalls } from './calls'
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

/** Calls: las últimas llamadas de todos los agentes, la más reciente primero; como mucho `limit`. */
export function buildCalls(s: Stats, limit?: number): CallRow[] {
  return latestCalls(s.calls.log, limit).map(c => rowOf(s, c))
}

/** Slowest: las más lentas de la sesión, de mayor a menor. */
export function buildSlowest(s: Stats): CallRow[] {
  return s.calls.slowest.map(c => rowOf(s, c))
}

/** Groups: cada categoría sumada de todos los agentes, con todas sus partes. */
export function buildGroups(s: Stats, now: number): GroupsView {
  return buildGroupsView(s, now)
}
