// Telemetría de tiempos: qué hace cada agente y cuánto tarda. Conecta los eventos del
// engine (turnos, pasos del modelo, herramientas, subagentes, diálogos de permiso) con
// las estadísticas y publica la vista del panel.

import type { EngineInterface, On } from 'claude-code'

import { PUBLISH_THROTTLE_MS, REFRESH_MS, RENAME_RELOAD_MS, TITLE_TRIES } from '../config'
import { SUBAGENT_TOOLS } from '../tools'
import { PANE_ID, PANE_TITLE, publishView, renderPane } from '../ui/pane'
import { toolKey } from './categories'
import { classifyBash } from './classify'
import { PhaseTracker } from './phases'
import { MAIN, addPhase, askFor, labelOf, loopOf, newStats, promptHead, queueFor, toolEnd, toolStart, waitFor } from './stats'
import type { LoopStatus, Stats } from './stats'
import { sessionTitle } from './title'
import { buildView } from './view'

const COMMAND = 'timings'

/**
 * El estado de la telemetría. `permissionAsks`: por agente, la herramienta de cada diálogo de
 * permiso abierto (su cronómetro está parado). `titleTries`: turnos de main en que se ha buscado
 * el título sin encontrarlo. `startCwd`: la carpeta con que arrancó la sesión (no sigue los `cd`).
 */
export type Telemetry = {
  stats: Stats
  lastPublish: number
  permissionAsks: Map<string, string[]>
  titleTries: number
  startCwd?: string
}

export function createTelemetry(): Telemetry {
  return { stats: newStats(performance.now()), lastPublish: 0, permissionAsks: new Map(), titleTries: 0 }
}

/** Publica la vista del panel; sin `force`, como mucho una vez por PUBLISH_THROTTLE_MS. */
function refresh($: EngineInterface, t: Telemetry, force = false): void {
  const now = performance.now()
  if (!force && now - t.lastPublish < PUBLISH_THROTTLE_MS) return
  t.lastPublish = now
  publishView($, buildView(t.stats, now)).catch(() => undefined)
}

/** El nombre de un agente para avisos (el dueño de un lock). */
export function ownerLabel(t: Telemetry, agentId: string | undefined): string {
  return labelOf(loopOf(t.stats, agentId))
}

/** El semáforo avisa de que un agente entra o sale de su cola: su cronómetro se para mientras tanto. */
export function lockQueued($: EngineInterface, t: Telemetry, agentId: string | undefined, isStart: boolean): void {
  queueFor(loopOf(t.stats, agentId), performance.now(), isStart)
  refresh($, t, true)
}

const STATUS: Record<string, LoopStatus> = {
  pending: 'running', running: 'running', waiting: 'running',
  idle: 'done', completed: 'done', failed: 'failed', killed: 'failed',
}

/**
 * Cierra diálogos de permiso abiertos del agente: el de `tool` (uno), o todos si no se dice cuál.
 * El diálogo no trae el id de la llamada, así que se empareja por nombre de herramienta: dos
 * diálogos abiertos de la misma herramienta en un lote se pueden cruzar, pero la pausa solo
 * acaba cuando no queda ninguno. True si cerró alguno.
 */
function endPermissionAsk(t: Telemetry, agentId: string | undefined, now: number, tool?: string): boolean {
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

/** Padre, estado, tipo y descripción de cada subagente que ya contamos, según el engine. */
async function syncAgents($: EngineInterface, t: Telemetry): Promise<void> {
  const agents = await $.agent.list()
  if (agents.length === 0) return
  // La carpeta del arranque: la actual puede seguir un `cd` de main y marcaría a todos.
  const sessionCwd = t.startCwd ?? (await $.session.cwd().catch(() => undefined))
  const now = performance.now()
  for (const a of agents) {
    let l = t.stats.loops.get(a.id)
    if (!l) {
      // Uno que ya trabajaba antes de una recarga (o de un /clear): se adopta al momento y se
      // cronometra desde ahora; lo anterior se perdió con la memoria del mod. Los terminados no.
      if (a.id === MAIN || STATUS[a.status] !== 'running') continue
      l = loopOf(t.stats, a.id, now)
      l.turnStartedAt = now
    }
    // Worktree: solo por su carpeta de trabajo; el engine da la suya propia (un worktree) o la de la sesión.
    if (sessionCwd && a.cwd && a.cwd !== sessionCwd) l.isWorktree = true
    l.parentId = a.parentId ?? l.parentId
    l.status = STATUS[a.status] ?? l.status
    l.type = l.type ?? a.type
    l.name = l.name ?? a.name
    l.description = l.description ?? (a.description || undefined)
  }
}

async function loadTitle($: EngineInterface, t: Telemetry): Promise<void> {
  const title = await sessionTitle($)
  if (title && title !== t.stats.title) {
    t.stats.title = title
    refresh($, t, true)
  }
}

export function registerTelemetry(on: On, t: Telemetry, openPane: boolean): void {
  on('session.start', async ($, e, next) => {
    t.startCwd ??= e.cwd
    await $.command.register({ name: COMMAND, description: 'Open the timings pane: where each agent and subagent spends its time' })
    try {
      $.clock.every(REFRESH_MS, () => {
        syncAgents($, t).catch(() => undefined)
        refresh($, t, true)
      })
    } catch {
      // Sin temporizador el panel se refresca igualmente con cada herramienta y turno.
    }
    loadTitle($, t).catch(() => undefined)
    refresh($, t, true)
    if (openPane) $.ui.open({ id: PANE_ID, title: PANE_TITLE }).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => renderPane($, e))

  // Los tiempos solo vuelven a cero con un /clear: la conversación empieza de nuevo.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      t.stats = newStats(performance.now())
      t.permissionAsks.clear()
      t.titleTries = 0
      refresh($, t, true)
    }
    return next(e)
  })

  // /rename cambia el nombre de main: se vuelve a leer en cuanto queda guardado.
  on('command.run', { command: 'rename' }, async ($, e, next) => {
    const r = await next(e)
    t.titleTries = 0
    loadTitle($, t)
      .then(() => $.clock.sleep(RENAME_RELOAD_MS))
      .then(() => loadTitle($, t))
      .catch(() => undefined)
    return r
  })

  on('command.run', { command: COMMAND }, async $ => {
    await syncAgents($, t).catch(() => undefined)
    refresh($, t, true)
    const opened = await $.ui.open({ id: PANE_ID, title: PANE_TITLE })
    if (opened.isPlaced) return { text: '⏱ Timings pane open (ctrl+x switches panes).', isTextDisplayOnly: true }
    return { text: `⏱ The pane could not be placed: ${opened.reason}`, isTextDisplayOnly: true }
  })

  // Vida de cada agente: suma de sus turnos.
  on('turn.start', async ($, e, next) => {
    // Main también: su tiempo es el de sus turnos, no el reloj (fuera de un turno no hace nada).
    const l = loopOf(t.stats, e.agentId, performance.now())
    l.turnStartedAt = performance.now()
    if (e.agentId !== undefined) l.status = 'running'
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    // Un permiso denegado acaba aquí o en el paso siguiente: la pausa termina.
    endPermissionAsk(t, e.agentId, performance.now())
    const l = t.stats.loops.get(e.agentId ?? MAIN)
    // Claude Code pone el título tras el primer prompt (y otra vez tras un /clear): se busca al acabar
    // los turnos de main mientras falte, hasta TITLE_TRIES veces (vuelve a contar tras /rename o /clear).
    if (e.agentId === undefined && !t.stats.title && t.titleTries < TITLE_TRIES) {
      t.titleTries++
      loadTitle($, t).catch(() => undefined)
    }
    if (l?.turnStartedAt !== undefined) {
      l.lifeMs += performance.now() - l.turnStartedAt
      l.turnStartedAt = undefined
      if (e.agentId !== undefined) l.status = e.reason === 'error' ? 'failed' : 'done'
    }
    refresh($, t, true)
    return next(e)
  })

  // Quién es cada subagente y quién lo lanzó.
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.deny === undefined && r.agentId) {
      const l = loopOf(t.stats, r.agentId, performance.now())
      l.parentId = e.parentAgentId
      l.type = e.subagentType || 'general-purpose'
      l.name = e.name
      l.description = e.description || undefined
      l.promptHead = promptHead(e.prompt)
      l.isWorktree = e.cwd?.includes('/worktrees/') ?? false
      l.model = l.model ?? r.model
      refresh($, t, true)
    }
    return r
  })

  // Fases del modelo dentro de cada petición: espera, thinking, texto, argumentos.
  on('turn.step', async function* ($, e, next) {
    // Si el modelo vuelve a pedir, ningún diálogo de permiso de este agente sigue abierto (se denegó).
    if (endPermissionAsk(t, e.agentId, performance.now())) refresh($, t, true)
    const loop = loopOf(t.stats, e.agentId)
    loop.model = e.model
    loop.effort = typeof e.effort === 'string' ? e.effort : undefined
    const stream = next(e)
    const tracker = new PhaseTracker(performance.now(), (phase, ms, calls) => addPhase(loop, phase, ms, calls))
    try {
      for (;;) {
        const r = await stream.next()
        if (r.done) return r.value
        tracker.onChunk(r.value, performance.now())
        yield r.value
      }
    } finally {
      tracker.finish(performance.now())
    }
  })

  // Un diálogo de permiso a punto de mostrarse: hasta que contestes, el cronómetro del agente se para
  // (como con AskUserQuestion). Termina cuando la herramienta corre, se deniega, o en el paso o fin de turno siguiente.
  on('classic.PermissionRequest', async ($, e, next) => {
    const id = e.agent_id ?? MAIN
    t.permissionAsks.set(id, [...(t.permissionAsks.get(id) ?? []), e.tool_name])
    askFor(loopOf(t.stats, e.agent_id), performance.now(), true)
    refresh($, t, true)
    const r = await next(e)
    // Si un hook ya contestó, no se muestra diálogo: no hay a quién esperar.
    if (r.decision && endPermissionAsk(t, e.agent_id, performance.now(), e.tool_name)) refresh($, t, true)
    return r
  })

  // Un permiso denegado (por la persona, una regla o el clasificador): cierre exacto de su diálogo.
  on('classic.PermissionDenied', async ($, e, next) => {
    if (endPermissionAsk(t, e.agent_id, performance.now(), e.tool_name)) refresh($, t, true)
    return next(e)
  })

  // Herramientas: tiempo de ejecución real, tras el permiso. Este hook va por fuera del semáforo
  // (se registra antes): la cola del lock es una pausa (lockQueued) y ese tiempo no cuenta.
  on('tool.run', async ($, e, next) => {
    const loop = loopOf(t.stats, e.agentId)
    if (endPermissionAsk(t, e.agentId, performance.now(), e.tool)) refresh($, t, true)
    const start = performance.now()
    // Esperar a un subagente no es trabajo de este agente: su cronómetro se pausa y solo se marca el estado.
    const isWait = SUBAGENT_TOOLS.has(e.tool)
    // Esperar a que contestes tampoco: se pausa y el panel muestra cuánto lleva esperando.
    const isAsk = e.tool === 'AskUserQuestion'
    if (isWait) waitFor(loop, start, true)
    if (isAsk) askFor(loop, start, true)
    if (isWait || isAsk) refresh($, t, true)
    // Las herramientas de un mismo lote corren a la vez: se reparten el tiempo de pared, no lo suman.
    const bash = e.tool === 'Bash' ? classifyBash(e.command) : undefined
    const flight = isWait || isAsk ? undefined : toolStart(loop, toolKey(e.tool, bash), start)
    try {
      return await next(e)
    } finally {
      if (isWait) waitFor(loop, performance.now(), false)
      else if (isAsk) askFor(loop, performance.now(), false)
      else if (flight !== undefined) toolEnd(loop, flight, performance.now())
      refresh($, t)
    }
  })
}
