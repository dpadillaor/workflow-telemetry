// El estado de la telemetría y cuándo se redibuja el panel. El panel construye la vista al
// dibujar (siempre al día); aquí solo se decide cuándo pedirle que vuelva a dibujar:
// tras un cambio («sucio»), agrupando los avisos seguidos y sin trabajo cuando nada cambia.

import type { EngineInterface } from 'claude-code'

import { redrawPane } from '../ui/pane'
import { newStats } from './stats'
import type { Stats } from './stats'

/** Sin prisa, el panel no se redibuja más de una vez por este intervalo (lo que quede, al siguiente tick). */
const THROTTLE_MS = 1000
/** Los cambios con prisa (fin de turno, un subagente, un permiso, la cola) se agrupan en un redibujo tras esto. */
const COALESCE_MS = 150
/** Un redibujo pedido que no llegó en este tiempo (temporizador rechazado) se da por perdido. */
const PENDING_STALE_MS = 2000

/**
 * El estado de la telemetría. `permissionAsks`: por agente, la herramienta de cada diálogo de
 * permiso abierto (su cronómetro está parado). `titleTries`: turnos de main en que se ha buscado
 * el título sin encontrarlo. `startCwd`: la carpeta con que arrancó la sesión (no sigue los `cd`).
 */
export type Telemetry = {
  stats: Stats
  permissionAsks: Map<string, string[]>
  titleTries: number
  startCwd?: string
  /** Hay cambios que el panel aún no ha dibujado. */
  dirty: boolean
  lastPublish: number
  /** Cuándo se pidió el redibujo agrupado en curso, si hay uno. */
  pendingSince?: number
  /** Si el panel está abierto: cerrado no se redibuja (al abrirlo se dibuja al día). */
  paneOpen: boolean
  /** Ticks del reloj desde que el mod se cargó (o desde el arranque de la sesión). */
  ticks: number
  /** Pide un redibujo agrupado desde donde no hay `$` (el semáforo); lo deja el arranque de la sesión. */
  redrawSoon?: () => void
}

export function createTelemetry(): Telemetry {
  return { stats: newStats(performance.now()), permissionAsks: new Map(), titleTries: 0, dirty: true, lastPublish: 0, paneOpen: true, ticks: 0 }
}

/** Pide al panel que vuelva a dibujar, si está abierto; cerrado, el cambio queda pendiente. */
export function publish($: EngineInterface, t: Telemetry): void {
  if (!t.paneOpen) return
  t.dirty = false
  t.lastPublish = performance.now()
  redrawPane($)
}

/**
 * Algo cambió. Sin `soon`, se redibuja si hace más de THROTTLE_MS del último (si no, al siguiente
 * tick). Con `soon`, en un solo redibujo COALESCE_MS después, aunque lleguen varios seguidos.
 */
export function changed($: EngineInterface, t: Telemetry, soon = false): void {
  t.dirty = true
  const now = performance.now()
  if (!soon) {
    if (now - t.lastPublish >= THROTTLE_MS) publish($, t)
    return
  }
  if (t.pendingSince !== undefined && now - t.pendingSince < PENDING_STALE_MS) return
  t.pendingSince = now
  try {
    $.clock.after(COALESCE_MS, () => flush($, t))
  } catch {
    // Sin temporizador, al momento.
    flush($, t)
  }
}

function flush($: EngineInterface, t: Telemetry): void {
  t.pendingSince = undefined
  if (t.dirty) publish($, t)
}
