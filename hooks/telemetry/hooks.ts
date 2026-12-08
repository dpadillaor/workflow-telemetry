// Telemetría de tiempos: qué hace cada agente y cuánto tarda. Conecta los eventos del
// engine (turnos, pasos del modelo, herramientas, subagentes) con las estadísticas y pide
// al panel que se redibuje. Los diálogos de permiso van en permission-pause.ts.

import type { AgentInfo, EngineInterface, On } from 'claude-code'

import { engineFiles, projectConfig } from '../project-config'
import type { ProjectSource } from '../project-config'
import { repoRootOf } from '../paths'
import { SUBAGENT_TOOLS } from '../tools'
import { PANE_ID, PANE_TITLE, renderPane, resetPanel } from '../ui/pane'
import { callLabel, recordCall, trimAgentCalls } from './calls'
import { categoryOfTool, categoryRules, toolKey } from './categories'
import type { CategoryRules } from './categories'
import { classifyBash } from './classify'
import { labelOf, promptHead } from './names'
import { endPermissionAsk, registerPermissionPause } from './permission-pause'
import { PhaseTracker } from './phases'
import type { GeneratedCall } from './phases'
import { changed, publish } from './state'
import type { Telemetry } from './state'
import { MAIN, addPhase, closeOpenPhase, addUsage, askFor, countRequest, dropGenerations, isLive, loopOf, newStats, noteCall, noteGeneration, queueFor, queuedAt, takeGeneration, toolEnd, toolStart, waitFor } from './stats'
import type { LoopStats, LoopStatus } from './stats'
import { sessionTitle } from './title'
import { takesGeneration } from './tree'
import { buildAgentFilter, buildCalls, buildGroups, buildSlowest, buildView, callCount } from './view'

export { createTelemetry } from './state'
export type { Telemetry } from './state'

const COMMAND = 'timings'

/** La raíz del repo de la sesión, para las rutas relativas del registro de llamadas. */
const rootOf = (t: Telemetry): string | undefined => (t.startCwd ? repoRootOf(t.startCwd) : undefined)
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

/** La clave de la herramienta de una llamada generada: la misma que tendrá al ejecutarse (tool.run). */
function generatedKey(call: GeneratedCall, rules: CategoryRules | undefined): string {
  return call.name === 'Bash' ? toolKey('Bash', classifyBash(call.command ?? '', rules)) : toolKey(call.name)
}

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
    // Tokens de uno sin datos propios (adoptado tras una recarga): los que el engine lleva de él.
    if (l.outputTokens === undefined && seedTokens(l, a)) isChanged = true
    // Su modelo, desde el primer momento (tras una recarga no hay que esperar a su siguiente petición).
    if (!l.model && a.model) {
      l.model = a.model
      l.effort = typeof a.effort === 'string' ? a.effort : undefined
      isChanged = true
    }
    const before = [l.isWorktree, l.parentId, l.status, l.type, l.name, l.description]
    // Worktree: solo por su carpeta de trabajo; el engine da la suya propia (un worktree) o la de la sesión.
    if (sessionCwd && a.cwd && a.cwd !== sessionCwd) l.isWorktree = true
    l.parentId = a.parentId ?? l.parentId
    l.status = STATUS[a.status] ?? l.status
    // Terminado: sus recientes se recortan (memoria acotada); sus más lentas se quedan.
    if (l.status !== 'running') trimAgentCalls(t.stats.calls, l.id)
    l.type = l.type ?? a.type
    l.name = l.name ?? a.name
    l.description = l.description ?? (a.description || undefined)
    const after = [l.isWorktree, l.parentId, l.status, l.type, l.name, l.description]
    if (before.some((v, i) => v !== after[i])) isChanged = true
  }
  if (isChanged) t.dirty = true
}

/**
 * La salida total sale de la suma de su `usage`; el contexto, de `tokenCount` (entrada de su
 * última petición más toda su salida) menos esa salida. True si había algo.
 */
function seedTokens(l: LoopStats, a: AgentInfo): boolean {
  const output = (a.usage ?? []).reduce((n, u) => n + u.output_tokens, 0)
  if (!a.usage?.length && !a.tokenCount) return false
  l.outputTokens = output
  if (a.tokenCount > output) l.contextTokens = a.tokenCount - output
  return true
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

/** `project`: el fichero del proyecto, que dice en qué categoría caen sus comandos propios. */
export function registerTelemetry(on: On, t: Telemetry, isPaneOpenAtStart: boolean, project: ProjectSource): void {
  on('session.start', async ($, e, next) => {
    t.startCwd ??= e.cwd
    projectConfig(engineFiles($), project, true).catch(() => undefined)
    t.ticks = 0
    t.redrawSoon = () => changed($, t, true)
    // Una versión anterior del mod ponía una línea de estado; esta no la usa: se borra la que quedara.
    try {
      $.ui.status(undefined)
    } catch {
      // Sin línea que borrar.
    }
    // El modelo de main, desde el arranque (el esfuerzo llega con su primera petición).
    $.session
      .model()
      .then(model => {
        const main = loopOf(t.stats, undefined)
        // Solo un modelo que se sabe abreviar: «Default (recommended)» no dice cuál es; llega con su primera petición.
        if (!main.model && /opus|sonnet|haiku|fable/i.test(model)) {
          main.model = model
          changed($, t, true)
        }
      })
      .catch(() => undefined)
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
    const now = performance.now()
    // Cada pestaña se construye solo si es la que se ve.
    return renderPane($, e, {
      tree: () => buildView(t.stats, now),
      agentFilter: agentId => buildAgentFilter(t.stats, agentId),
      calls: (limit, agentId) => buildCalls(t.stats, limit, agentId),
      callCount: agentId => callCount(t.stats, agentId),
      slowest: agentId => buildSlowest(t.stats, agentId),
      groups: agentId => buildGroups(t.stats, now, agentId),
    })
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
      await resetPanel($).catch(() => undefined)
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
    if (l) {
      closeOpenPhase(l, performance.now())
      dropGenerations(l)
    }
    if (l?.turnStartedAt !== undefined) {
      l.lifeMs += performance.now() - l.turnStartedAt
      l.turnStartedAt = undefined
      if (e.agentId !== undefined) {
        l.status = e.reason === 'error' ? 'failed' : 'done'
        trimAgentCalls(t.stats.calls, l.id)
      }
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
    // Las llamadas del paso anterior ya se ejecutaron: las que no (denegadas) dejan su generación en su fase.
    dropGenerations(loop)
    loop.model = e.model
    loop.effort = typeof e.effort === 'string' ? e.effort : undefined
    // Las reglas del proyecto (en caché): los argumentos de un Bash van a 📝 solo si al ejecutarse será writing.
    // Sin esperar: la petición sale ya y las reglas llegan (casi siempre de la caché) antes que los argumentos.
    let rules: CategoryRules | undefined
    projectConfig(engineFiles($), project)
      .then(c => (rules = categoryRules(c.categories)))
      .catch(() => undefined)
    const stream = next(e)
    const tracker = new PhaseTracker(
      performance.now(),
      // Si turn.complete ya cerró la fase (paso abandonado), no se vuelve a sumar.
      (phase, ms, calls, call) => {
        if (loop.openPhase?.closed) return
        addPhase(loop, phase, ms, calls)
        // Generar un Edit/Write o un Bash que escribe: se apunta su llamada para sumarlo a su línea al ejecutarse.
        if (call) noteGeneration(loop, call.id, generatedKey(call, rules), ms)
      },
      open => (loop.openPhase = open),
      () => rules,
    )
    // Los tokens de la petición: del trozo `stop` (la respuesta acabó entera) o, si no llegó, del resultado.
    let isCounted = false
    // La petición cuenta una vez, al dar respuesta (el trozo `stop` o el resultado); razonó si llegó
    // algún trozo `thinking`. Una petición cortada antes no cuenta.
    let isAnswered = false
    let isReasoned = false
    const answered = () => {
      if (isAnswered) return
      isAnswered = true
      countRequest(loop, isReasoned)
    }
    try {
      for (;;) {
        const r = await stream.next()
        if (r.done) {
          if (!isCounted && r.value.usage) addUsage(loop, r.value.usage)
          // Sin `stop` ni tokens en el resultado no hubo respuesta (cortada o error): no cuenta.
          if (r.value.usage) answered()
          return r.value
        }
        if (r.value.kind === 'thinking') isReasoned = true
        if (r.value.kind === 'stop') answered()
        if (r.value.kind === 'stop' && r.value.usage && !isCounted) {
          addUsage(loop, r.value.usage)
          isCounted = true
        }
        tracker.onChunk(r.value, performance.now())
        yield r.value
      }
    } finally {
      tracker.finish(performance.now())
      t.dirty = true
    }
  })

  // Una compactación deja el contexto del agente (main, o el subagente de `agentId`) en `tokensAfter`
  // al momento, sin esperar a su siguiente petición. La petición del resumidor no suma a su salida
  // (no es un paso del agente) y los tiempos no se tocan.
  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    const l = t.stats.loops.get(e.agentId ?? MAIN)
    if (l && r.skip === undefined && e.trigger !== 'precompute' && r.tokensAfter !== undefined) {
      l.contextTokens = r.tokensAfter
      changed($, t, true)
    }
    return r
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
    const bash = e.tool === 'Bash' ? classifyBash(e.command, categoryRules((await projectConfig(engineFiles($), project)).categories)) : undefined
    const key = toolKey(e.tool, bash)
    // Lo que tardó el modelo en generar sus argumentos (un Edit, un Bash que escribe) pasa a su línea.
    const generatedMs = isWait || isAsk ? 0 : takeGeneration(loop, e.tool_use_id, key, takesGeneration(key))
    const flight = isWait || isAsk ? undefined : toolStart(loop, key, start)
    const startedAt = Date.now()
    // La espera en la cola del semáforo (va por dentro) no es de la llamada: se resta de su duración.
    const queuedBefore = queuedAt(loop, start)
    try {
      return await next(e)
    } finally {
      const end = performance.now()
      if (isWait) waitFor(loop, end, false)
      else if (isAsk) askFor(loop, end, false)
      else if (flight !== undefined) {
        toolEnd(loop, flight, end)
        // Generarla más ejecutarla, sin la cola del semáforo: así avg, max, Calls y Slowest la ven entera.
        const ms = generatedMs + Math.max(0, end - start - (queuedAt(loop, end) - queuedBefore))
        // Para Groups, la suma y la más lenta de su clave; para Calls y Slowest, un push y como mucho una inserción en 20.
        noteCall(loop.tools, key, ms)
        // Empieza al empezar a generarla: así hora y duración cuadran.
        recordCall(t.stats.calls, { agentId: loop.id, at: startedAt - generatedMs, ms, label: callLabel(e.tool, e as Record<string, unknown>, rootOf(t)), category: bash?.category ?? categoryOfTool(e.tool) })
      }
      changed($, t)
    }
  })
}
