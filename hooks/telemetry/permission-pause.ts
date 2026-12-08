// Los diálogos de permiso paran el cronómetro del agente hasta que contestas (como AskUserQuestion).
// La pausa termina cuando la herramienta corre, se deniega, o en el paso o fin de turno siguiente.

import type { On } from 'claude-code'

import { changed } from './state'
import type { Telemetry } from './state'
import { MAIN, askFor, loopOf } from './stats'

/**
 * Cierra diálogos de permiso abiertos del agente: el de `tool` (uno), o todos si no se dice cuál.
 * El diálogo no trae el id de la llamada, así que se empareja por nombre de herramienta: dos
 * diálogos abiertos de la misma herramienta en un lote se pueden cruzar, pero la pausa solo
 * acaba cuando no queda ninguno. True si cerró alguno.
 */
export function endPermissionAsk(t: Telemetry, agentId: string | undefined, now: number, tool?: string): boolean {
  const id = agentId ?? MAIN
  const open = t.permissionAsks.get(id)
  if (!open?.length) return false
  const i = tool === undefined ? 0 : open.indexOf(tool)
  if (i < 0) return false
  const closed = open.splice(i, tool === undefined ? open.length : 1)
  if (open.length === 0) t.permissionAsks.delete(id)
  const l = t.stats.loops.get(id)
  if (l) for (const _ of closed) askFor(l, now, false)
  return true
}

export function registerPermissionPause(on: On, t: Telemetry): void {
  // Un diálogo a punto de mostrarse: hasta que contestes, el cronómetro del agente se para.
  on('classic.PermissionRequest', async ($, e, next) => {
    const id = e.agent_id ?? MAIN
    t.permissionAsks.set(id, [...(t.permissionAsks.get(id) ?? []), e.tool_name])
    askFor(loopOf(t.stats, e.agent_id), performance.now(), true)
    changed($, t, true)
    const r = await next(e)
    // Si un hook ya contestó, no se muestra diálogo: no hay a quién esperar.
    if (r.decision && endPermissionAsk(t, e.agent_id, performance.now(), e.tool_name)) changed($, t, true)
    return r
  })

  // Un permiso denegado (por la persona, una regla o el clasificador): cierre exacto de su diálogo.
  on('classic.PermissionDenied', async ($, e, next) => {
    if (endPermissionAsk(t, e.agent_id, performance.now(), e.tool_name)) changed($, t, true)
    return next(e)
  })
}
