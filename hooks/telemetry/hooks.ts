// Telemetría de tiempos: qué hace cada agente y cuánto tarda. Conecta los eventos del
// engine (turnos, pasos del modelo, herramientas, subagentes) con las estadísticas y pide
// al panel que se redibuje. Los diálogos de permiso van en permission-pause.ts.

import type { EngineInterface, On } from 'claude-code'

import { SUBAGENT_TOOLS } from '../tools'
import { PANE_ID, PANE_TITLE, renderPane, resetCollapsed } from '../ui/pane'
import { toolKey } from './categories'
import { classifyBash } from './classify'
import { labelOf, promptHead } from './names'
import { endPermissionAsk, registerPermissionPause } from './permission-pause'
import { PhaseTracker } from './phases'
import { changed, publish } from './state'
import type { Telemetry } from './state'
import { MAIN, addPhase, askFor, isLive, loopOf, newStats, queueFor, toolEnd, toolStart, waitFor } from './stats'
import type { LoopStatus } from './stats'
import { sessionTitle } from './title'
import { buildView } from './view'

export { createTelemetry } from './state'
export type { Telemetry } from './state'

const COMMAND = 'timings'
/** Cada cuánto se mira si el panel debe redibujarse y se sincroniza la lista de agentes. */
const TICK_MS = 2000
/**
 * Ticks del principio en que se pide la lista de agentes aunque no se conozca ningún subagente:
 * tras una recarga el mod solo conoce a main, y así adopta a los que ya trabajaban. Luego basta agent.spawn.
 */
const ADOPT_TICKS = 3
/** Turnos seguidos de main que se busca el título antes de rendirse (sin título automático, `-p`…). */
const TITLE_TRIES = 3
/** Tras /rename el título se vuelve a leer pasado este tiempo, por si aún no estaba guardado. */
const RENAME_RELOAD_MS = 3000

/** El nombre de un agente para avisos (el dueño de un lock). */
export function ownerLabel(t: Telemetry, agentId: string | undefined): string {
  return labelOf(loopOf(t.stats, agentId))
}

/**
 * El semáforo avisa de que un agente entra o sale de su cola: su cronómetro se para mientras tanto.
 * No trae `$`: el redibujo lo pide el aviso que dejó el arranque de la sesión (o el siguiente tick).
 */
export function lockQueued(t: Telemetry, agentId: string | undefined, isStart: boolean): void {
  queueFor(loopOf(t.stats, agentId), performance.now(), isStart)
  t.dirty = true
  t.redrawSoon?.()
}

const STATUS: Record<string, LoopStatus> = {
  pending: 'running', running: 'running', waiting: 'running',
  idle: 'done', completed: 'done', failed: 'failed', killed: 'failed',
}

/** Padre, estado, tipo y descripción de cada subagente que ya contamos, según el engine. */
async function syncAgents($: EngineInterface, t: Telemetry): Promise<void> {
  const agents = await $.agent.list()
  if (agents.length === 0) return
  // La carpeta del arranque: la actual puede seguir un `cd` de main y marcaría a todos.
  const sessionCwd = t.startCwd ?? (await $.session.cwd().catch(() => undefined))
  const now = performance.now()
  let isChanged = false
  for (const a of agents) {
    let l = t.stats.loops.get(a.id)
    if (!l) {
      // Uno que ya trabajaba antes de una recarga (o de un /clear): se adopta al momento y se
      // cronometra desde ahora; lo anterior se perdió con la memoria del mod. Los terminados no.
      if (a.id === MAIN || STATUS[a.status] !== 'running') continue
      l = loopOf(t.stats, a.id, now)
      l.turnStartedAt = now
      isChanged = true
    }
    const before = [l.isWorktree, l.parentId, l.status, l.type, l.name, l.description]
    // Worktree: solo por su carpeta de trabajo; el engine da la suya propia (un worktree) o la de la sesión.
    if (sessionCwd && a.cwd && a.cwd !== sessionCwd) l.isWorktree = true
    l.parentId = a.parentId ?? l.parentId
    l.status = STATUS[a.status] ?? l.status
    l.type = l.type ?? a.type
    l.name = l.name ?? a.name
    l.description = l.description ?? (a.description || undefined)
    const after = [l.isWorktree, l.parentId, l.status, l.type, l.name, l.description]
    if (before.some((v, i) => v !== after[i])) isChanged = true
  }
  if (isChanged) t.dirty = true
}

/**
 * Cada TICK_MS: la lista de agentes solo si hay subagentes (o en los primeros ticks, para adoptar
 * los que ya corrían), y un redibujo solo si algo cambió o algún reloj avanza.
 */
async function tick($: EngineInterface, t: Telemetry): Promise<void> {
  t.ticks++
  if (t.stats.loops.size > 1 || t.ticks <= ADOPT_TICKS) await syncAgents($, t).catch(() => undefined)
  if (t.dirty || isLive(t.stats)) publish($, t)
}

async function loadTitle($: EngineInterface, t: Telemetry): Promise<void> {
  const title = await sessionTitle($)
  if (title && title !== t.stats.title) {
    t.stats.title = title
    changed($, t, true)
  }
}

/** Abre el panel; al abrirse se dibuja al día. */
async function openPane($: EngineInterface, t: Telemetry) {
  t.paneOpen = true
  t.dirty = true
  const opened = await $.ui.open({ id: PANE_ID, title: PANE_TITLE })
  publish($, t)
  return opened
}

export function registerTelemetry(on: On, t: Telemetry, isPaneOpenAtStart: boolean): void {
  on('session.start', async ($, e, next) => {
    t.startCwd ??= e.cwd
    t.ticks = 0
    t.redrawSoon = () => changed($, t, true)
    await $.command.register({ name: COMMAND, description: 'Open the timings pane: where each agent and subagent spends its time' })
    try {
      $.clock.every(TICK_MS, () => {
        tick($, t).catch(() => undefined)
      })
    } catch {
      // Sin temporizador el panel se redibuja igualmente con cada herramienta y turno.
    }
    syncAgents($, t).catch(() => undefined)
    loadTitle($, t).catch(() => undefined)
    if (isPaneOpenAtStart) openPane($, t).catch(() => undefined)
    return next(e)
  })

  // La vista se construye al dibujar: siempre al día, aunque el último redibujo pedido aún no llegara.
  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => {
    // Si se dibuja es que está abierto, lo abriera quien lo abriera (el engine al reanudar, otro plugin):
    // sin esto quedaría congelado, porque solo /timings y el arranque lo marcan como abierto.
    t.paneOpen = true
    return renderPane($, e, buildView(t.stats, performance.now()))
  })

  // Con el panel cerrado no se redibuja nada.
  on('ui.close', async ($, e, next) => {
    const r = await next(e)
    if (e.id === PANE_ID) t.paneOpen = false
    return r
  })

  // Los tiempos solo vuelven a cero con un /clear: la conversación empieza de nuevo.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      t.stats = newStats(performance.now())
      t.permissionAsks.clear()
      t.titleTries = 0
      await resetCollapsed($).catch(() => undefined)
      changed($, t, true)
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
    const opened = await openPane($, t)
    if (opened.isPlaced) return { text: '⏱ Timings pane open (ctrl+x switches panes).', isTextDisplayOnly: true }
    return { text: `⏱ The pane could not be placed: ${opened.reason}`, isTextDisplayOnly: true }
  })

  // Vida de cada agente: suma de sus turnos.
  on('turn.start', async ($, e, next) => {
    // Main también: su tiempo es el de sus turnos, no el reloj (fuera de un turno no hace nada).
    const l = loopOf(t.stats, e.agentId, performance.now())
    l.turnStartedAt = performance.now()
    if (e.agentId !== undefined) l.status = 'running'
    changed($, t)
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
    changed($, t, true)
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
      changed($, t, true)
    }
    return r
  })

  // Fases del modelo dentro de cada petición: espera, thinking, texto, argumentos.
  on('turn.step', async function* ($, e, next) {
    // Si el modelo vuelve a pedir, ningún diálogo de permiso de este agente sigue abierto (se denegó).
    if (endPermissionAsk(t, e.agentId, performance.now())) changed($, t, true)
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
      t.dirty = true
    }
  })

  registerPermissionPause(on, t)

  // Herramientas: tiempo de ejecución real, tras el permiso. Este hook va por fuera del semáforo
  // (se registra antes): la cola del lock es una pausa (lockQueued) y ese tiempo no cuenta.
  on('tool.run', async ($, e, next) => {
    const loop = loopOf(t.stats, e.agentId)
    if (endPermissionAsk(t, e.agentId, performance.now(), e.tool)) changed($, t, true)
    const start = performance.now()
    // Esperar a un subagente no es trabajo de este agente: su cronómetro se pausa y solo se marca el estado.
    const isWait = SUBAGENT_TOOLS.has(e.tool)
    // Esperar a que contestes tampoco: se pausa y el panel muestra cuánto lleva esperando.
    const isAsk = e.tool === 'AskUserQuestion'
    if (isWait) waitFor(loop, start, true)
    if (isAsk) askFor(loop, start, true)
    if (isWait || isAsk) changed($, t, true)
    // Las herramientas de un mismo lote corren a la vez: se reparten el tiempo de pared, no lo suman.
    const bash = e.tool === 'Bash' ? classifyBash(e.command) : undefined
    const flight = isWait || isAsk ? undefined : toolStart(loop, toolKey(e.tool, bash), start)
    try {
      return await next(e)
    } finally {
      if (isWait) waitFor(loop, performance.now(), false)
      else if (isAsk) askFor(loop, performance.now(), false)
      else if (flight !== undefined) toolEnd(loop, flight, performance.now())
      changed($, t)
    }
  })
}
