import type { EngineInterface, Register } from 'claude-code'

import { classifyBash, isPythonCommand } from './lib/classify'
import { statusLine } from './lib/format'
import { acquire, lockGroupOf, lockPath, release } from './lib/locks'
import type { Held } from './lib/locks'
import { fileToolAllowed, normalize, repoRootOf, worktreeAllowed } from './lib/permissions'
import type { Rules } from './lib/permissions'
import { buildView } from './lib/view'
import { PANE_ID, PANE_TITLE, publishView, renderPane } from './pane'
import { MAIN, WRITE_TOOLS, add, addPhase, count, labelOf, loopOf, newStats, promptHead, toolKey, waitFor, askFor, queueFor, toolStart, toolEnd } from './lib/stats'
import type { LoopStats, LoopStatus, Phase, Stats } from './lib/stats'

const COMMAND = 'timings'

/**
 * `permissionAsks`: por agente, la herramienta de cada diálogo de permiso abierto (su cronómetro está parado).
 * `titleTries`: turnos de main en que se ha buscado el título sin encontrarlo.
 * `startCwd`: la carpeta con que arrancó la sesión (no sigue los `cd` del Bash de main).
 */
type Ctx = {
  stats: Stats
  lastStatus: number
  enabled: boolean
  permissionAsks: Map<string, string[]>
  titleTries: number
  startCwd?: string
}

/** Turnos seguidos de main que se busca el título antes de rendirse (sin título automático, `-p`…). */
const TITLE_TRIES = 3

function refresh($: EngineInterface, ctx: Ctx, force = false): void {
  const now = performance.now()
  if (!force && now - ctx.lastStatus < 1000) return
  ctx.lastStatus = now
  if (ctx.enabled) $.ui.status(statusLine(ctx.stats, now))
  publishView($, buildView(ctx.stats, now)).catch(() => undefined)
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
function endPermissionAsk(ctx: Ctx, agentId: string | undefined, now: number, tool?: string): boolean {
  const id = agentId ?? MAIN
  const open = ctx.permissionAsks.get(id)
  if (!open?.length) return false
  const i = tool === undefined ? 0 : open.indexOf(tool)
  if (i < 0) return false
  const closed = open.splice(i, tool === undefined ? open.length : 1)
  if (open.length === 0) ctx.permissionAsks.delete(id)
  const l = ctx.stats.loops.get(id)
  if (l) for (const _ of closed) askFor(l, now, false)
  return true
}

/** Padre, estado, tipo y descripción de cada subagente que ya contamos, según el engine. */
async function syncAgents($: EngineInterface, ctx: Ctx): Promise<void> {
  const agents = await $.agent.list()
  if (!agents.some(a => ctx.stats.loops.has(a.id))) return
  // La carpeta del arranque: la actual puede seguir un `cd` de main y marcaría a todos.
  const sessionCwd = ctx.startCwd ?? (await $.session.cwd().catch(() => undefined))
  for (const a of agents) {
    const l = ctx.stats.loops.get(a.id)
    if (!l) continue
    // Worktree: solo por su carpeta de trabajo; el engine da la suya propia (un worktree) o la de la sesión.
    if (sessionCwd && a.cwd && a.cwd !== sessionCwd) l.isWorktree = true
    l.parentId = a.parentId ?? l.parentId
    l.status = STATUS[a.status] ?? l.status
    l.type = l.type ?? a.type
    l.name = l.name ?? a.name
    l.description = l.description ?? (a.description || undefined)
  }
}

/** Si el nombre está en su carpeta aunque no se pueda resolver (un enlace roto). */
async function isListed($: EngineInterface, path: string): Promise<boolean> {
  const cut = path.lastIndexOf('/')
  const entries = await $.fs.list(path.slice(0, cut) || '/').catch(() => undefined)
  return entries === undefined || entries.some(x => x.name === path.slice(cut + 1))
}

/**
 * La ruta real (enlaces resueltos) del fichero, o de su carpeta si aún no
 * existe. Un nombre que existe pero no resuelve (enlace roto) da undefined:
 * no se sube al padre, porque escribir ahí seguiría el enlace.
 */
async function realPathOf($: EngineInterface, path: string): Promise<string | undefined> {
  for (let p = path, i = 0; p && p !== '/' && i < 64; p = p.slice(0, p.lastIndexOf('/')) || '/', i++) {
    const st = await $.fs.stat(p, { resolve: true }).catch(() => undefined)
    if (st) return st.realPath === undefined || st.isLink && st.realPath === p ? undefined : st.realPath + path.slice(p.length)
    if (await isListed($, p)) return undefined
  }
  return undefined
}

const TITLE_CHUNK = 2 * 1024 * 1024
const TITLE_MAX_CHUNKS = 8

/**
 * El título de la sesión, leído del fichero de la conversación de atrás hacia delante:
 * el último `/rename` (custom-title) gana; si no hay, el que puso Claude Code (ai-title).
 */
async function sessionTitle($: EngineInterface): Promise<string | undefined> {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath) return undefined
  let end = (await $.fs.stat(transcriptPath)).size
  let aiTitle: string | undefined
  for (let i = 0; i < TITLE_MAX_CHUNKS && end > 0; i++) {
    const offset = Math.max(0, end - TITLE_CHUNK)
    // Se solapa un poco con el trozo siguiente para no partir una línea con el título.
    const text = await $.fs.read(transcriptPath, { offset, length: end - offset + 4096 })
    const custom = lastMatch(text, /"customTitle":"((?:[^"\\]|\\.)*)"/g)
    if (custom) return custom
    aiTitle ??= lastMatch(text, /"aiTitle":"((?:[^"\\]|\\.)*)"/g)
    end = offset
  }
  return aiTitle
}

function lastMatch(text: string, re: RegExp): string | undefined {
  let found: string | undefined
  for (const m of text.matchAll(re)) found = m[1]
  if (found === undefined) return undefined
  try {
    return JSON.parse(`"${found}"`) as string
  } catch {
    return found
  }
}

async function loadTitle($: EngineInterface, ctx: Ctx): Promise<void> {
  const title = await sessionTitle($)
  if (title && title !== ctx.stats.title) {
    ctx.stats.title = title
    refresh($, ctx, true)
  }
}

/** Los argumentos (JSON) de un Bash ejecutan Python; si aún no parsean, se mira el texto. */
function isPythonArgs(json: string): boolean {
  try {
    const args: unknown = JSON.parse(json)
    if (args && typeof args === 'object' && 'command' in args && typeof args.command === 'string') return isPythonCommand(args.command)
  } catch {
    // JSON incompleto: un bloque cortado.
  }
  return /\bpython\d*(\.\d+)?\s/.test(json)
}

const list = (v: unknown, fallback: string) =>
  String(v ?? fallback).split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean)

export const register: Register = (on, options) => {
  const rules: Rules = {
    autoDirs: list(options.autoApproveDirs, 'tooling'),
    worktreeDirs: list(options.worktreeDirs, '.claude/worktrees'),
  }
  const autoApprove = options.autoApprove !== false
  const lockEnabled = options.lock !== false
  const lockDir = String(options.lockDir ?? '/tmp')
  const timeoutMs = Number(options.lockTimeoutMinutes ?? 8) * 60_000
  const ctx: Ctx = { stats: newStats(performance.now()), lastStatus: 0, enabled: options.statusLine !== false, permissionAsks: new Map(), titleTries: 0 }

  on('session.start', async ($, e, next) => {
    ctx.startCwd ??= e.cwd
    await $.command.register({ name: COMMAND, description: 'Open the timings pane: where each agent and subagent spends its time' })
    try {
      $.clock.every(2000, () => {
        syncAgents($, ctx).catch(() => undefined)
        refresh($, ctx, true)
      })
    } catch {
      // Sin temporizador el panel se refresca igualmente con cada herramienta y turno.
    }
    loadTitle($, ctx).catch(() => undefined)
    refresh($, ctx, true)
    if (options.openPane !== false) $.ui.open({ id: PANE_ID, title: PANE_TITLE }).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => renderPane($, e))

  // Los tiempos solo vuelven a cero con un /clear: la conversación empieza de nuevo.
  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      ctx.stats = newStats(performance.now())
      ctx.permissionAsks.clear()
      ctx.titleTries = 0
      refresh($, ctx, true)
    }
    return next(e)
  })

  // /rename cambia el nombre de main: se vuelve a leer en cuanto queda guardado.
  on('command.run', { command: 'rename' }, async ($, e, next) => {
    const r = await next(e)
    ctx.titleTries = 0
    loadTitle($, ctx)
      .then(() => $.clock.sleep(3000))
      .then(() => loadTitle($, ctx))
      .catch(() => undefined)
    return r
  })

  on('command.run', { command: COMMAND }, async $ => {
    await syncAgents($, ctx).catch(() => undefined)
    refresh($, ctx, true)
    const opened = await $.ui.open({ id: PANE_ID, title: PANE_TITLE })
    if (opened.isPlaced) return { text: '⏱ Timings pane open (ctrl+x switches panes).', isTextDisplayOnly: true }
    return { text: `⏱ The pane could not be placed: ${opened.reason}`, isTextDisplayOnly: true }
  })

  // Vida de cada subagente: suma de sus turnos.
  on('turn.start', async ($, e, next) => {
    // Main también: su tiempo es el de sus turnos, no el reloj (fuera de un turno no hace nada).
    const l = loopOf(ctx.stats, e.agentId, performance.now())
    l.turnStartedAt = performance.now()
    if (e.agentId !== undefined) l.status = 'running'
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    // Un permiso denegado acaba aquí o en el paso siguiente: la pausa termina.
    endPermissionAsk(ctx, e.agentId, performance.now())
    const l = ctx.stats.loops.get(e.agentId ?? MAIN)
    // Claude Code pone el título tras el primer prompt (y otra vez tras un /clear): se busca al acabar
    // los turnos de main mientras falte, hasta TITLE_TRIES veces (vuelve a contar tras /rename o /clear).
    if (e.agentId === undefined && !ctx.stats.title && ctx.titleTries < TITLE_TRIES) {
      ctx.titleTries++
      loadTitle($, ctx).catch(() => undefined)
    }
    if (l?.turnStartedAt !== undefined) {
      l.lifeMs += performance.now() - l.turnStartedAt
      l.turnStartedAt = undefined
      if (e.agentId !== undefined) l.status = e.reason === 'error' ? 'failed' : 'done'
    }
    refresh($, ctx, true)
    return next(e)
  })

  // Quién es cada subagente y quién lo lanzó.
  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if (r.deny === undefined && r.agentId) {
      const l = loopOf(ctx.stats, r.agentId, performance.now())
      l.parentId = e.parentAgentId
      l.type = e.subagentType || 'general-purpose'
      l.name = e.name
      l.description = e.description || undefined
      l.promptHead = promptHead(e.prompt)
      l.isWorktree = e.cwd?.includes('/worktrees/') ?? false
      l.model = l.model ?? r.model
      refresh($, ctx, true)
    }
    return r
  })

  // Fases del modelo dentro de cada petición: espera, thinking, texto, argumentos.
  on('turn.step', async function* ($, e, next) {
    // Si el modelo vuelve a pedir, ningún diálogo de permiso de este agente sigue abierto (se denegó).
    if (endPermissionAsk(ctx, e.agentId, performance.now())) refresh($, ctx, true)
    const loop = loopOf(ctx.stats, e.agentId)
    loop.model = e.model
    loop.effort = typeof e.effort === 'string' ? e.effort : undefined
    const stream = next(e)
    let phase: Phase = 'waiting'
    let since = performance.now()
    // Argumentos del bloque Bash en curso: si ejecuta Python, generarlos es escribir un script.
    let bashJson: string | undefined
    const current = (): Phase => phase
    const close = (p: Phase) => {
      const now = performance.now()
      const isPython = phase === 'toolArgs' && bashJson !== undefined && isPythonArgs(bashJson)
      addPhase(loop, isPython ? 'pythonWrite' : phase, now - since, phase === 'waiting' ? 0 : 1)
      phase = p
      since = now
    }
    const switchTo = (p: Phase) => {
      if (p !== phase) close(p)
    }
    try {
      for (;;) {
        const r = await stream.next()
        if (r.done) return r.value
        const k = r.value.kind
        // La cabecera de la respuesta (un chunk `engine`) cierra la espera: desde ahí el modelo
        // genera, y lo que no se ve antes del primer texto es razonamiento (omitido en Claude Code).
        if (k === 'thinking' || (k === 'engine' && current() === 'waiting')) switchTo('thinking')
        else if (k === 'text') switchTo('writing')
        else if (k === 'tool') {
          // Cada herramienta es un bloque nuevo: se cierra el anterior aunque sea de la misma fase.
          close(WRITE_TOOLS.has(r.value.name) ? 'fileWrite' : 'toolArgs')
          bashJson = r.value.name === 'Bash' ? '' : undefined
        } else if (k === 'input') {
          if (bashJson !== undefined) bashJson += r.value.json
          if (current() !== 'fileWrite') switchTo('toolArgs')
        }
        yield r.value
      }
    } finally {
      close(phase)
    }
  })

  // Un diálogo de permiso a punto de mostrarse: hasta que contestes, el cronómetro del agente se para
  // (como con AskUserQuestion). Termina cuando la herramienta corre, o en el paso o fin de turno siguiente si se deniega.
  on('classic.PermissionRequest', async ($, e, next) => {
    const id = e.agent_id ?? MAIN
    ctx.permissionAsks.set(id, [...(ctx.permissionAsks.get(id) ?? []), e.tool_name])
    askFor(loopOf(ctx.stats, e.agent_id), performance.now(), true)
    refresh($, ctx, true)
    const r = await next(e)
    // Si un hook ya contestó, no se muestra diálogo: no hay a quién esperar.
    if (r.decision && endPermissionAsk(ctx, e.agent_id, performance.now(), e.tool_name)) refresh($, ctx, true)
    return r
  })

  // Un permiso denegado (por la persona, una regla o el clasificador): cierre exacto de su diálogo.
  on('classic.PermissionDenied', async ($, e, next) => {
    if (endPermissionAsk(ctx, e.agent_id, performance.now(), e.tool_name)) refresh($, ctx, true)
    return next(e)
  })

  // Herramientas: tiempo de ejecución real (tras el permiso) y semáforo.
  on('tool.run', async ($, e, next) => {
    const loop: LoopStats = loopOf(ctx.stats, e.agentId)
    if (endPermissionAsk(ctx, e.agentId, performance.now(), e.tool)) refresh($, ctx, true)
    const command = e.tool === 'Bash' ? e.command : undefined
    const bash = command !== undefined ? classifyBash(command) : undefined
    const background = e.tool === 'Bash' && e.run_in_background === true
    const group = lockEnabled && command !== undefined && !background ? lockGroupOf(command) : undefined
    let held: Held | undefined
    if (group) {
      const root = repoRootOf(await $.session.root())
      // En la cola el agente no trabaja: su cronómetro se para y el panel muestra cuánto lleva en cola.
      let isQueued = false
      try {
        const res = await acquire($, {
          path: lockPath(lockDir, root, group),
          owner: `${labelOf(loop)} · ${bash?.sub ?? group}`,
          timeoutMs,
          staleMs: 20 * 60_000,
          pollMs: 500,
          signal: next.signal,
          onQueued: holder => {
            isQueued = true
            queueFor(loop, performance.now(), true)
            refresh($, ctx, true)
            $.ui.toast(`🔒 ${group}: queued behind “${holder}”`)
          },
        })
        held = res.held
        if (res.queued) add(ctx.stats.queued, group, res.waitedMs)
        if (!res.held) {
          ctx.stats.lockTimeouts++
          $.ui.toast(`🔒 ${group}: waited too long, running without the lock`)
        }
      } finally {
        if (isQueued) queueFor(loop, performance.now(), false)
      }
    }
    const start = performance.now()
    // Esperar a un subagente no es trabajo de este agente: su cronómetro se pausa y solo se marca el estado.
    const isWait = e.tool === 'Agent' || String(e.tool) === 'Task'
    // Esperar a que contestes tampoco: se pausa y el panel muestra cuánto lleva esperando.
    const isAsk = e.tool === 'AskUserQuestion'
    if (isWait) waitFor(loop, start, true)
    if (isAsk) askFor(loop, start, true)
    if (isWait || isAsk) refresh($, ctx, true)
    // Las herramientas de un mismo lote corren a la vez: se reparten el tiempo de pared, no lo suman.
    const flight = isWait || isAsk ? undefined : toolStart(loop, toolKey(e.tool, bash), start)
    try {
      return await next(e)
    } finally {
      if (isWait) waitFor(loop, performance.now(), false)
      else if (isAsk) askFor(loop, performance.now(), false)
      else if (flight !== undefined) toolEnd(loop, flight, performance.now())
      await release($, held)
      refresh($, ctx)
    }
  })

  // Auto-aprobación: solo convierte un "ask" en "allow"; nunca toca un deny.
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    if (!autoApprove || verdict.decision !== 'ask') return verdict
    const cwd = await $.session.cwd()
    const input = e.input as { command?: unknown }
    let why = fileToolAllowed(e.tool, e.input, cwd, rules)
    if (why) {
      // Un enlace dentro de la carpeta que apunte fuera no se aprueba.
      const raw = (e.input as { file_path?: string; notebook_path?: string })
      const real = await realPathOf($, normalize(raw.file_path ?? raw.notebook_path ?? '', cwd))
      const realCwd = await realPathOf($, cwd)
      if (!real || !realCwd || !fileToolAllowed(e.tool, { file_path: real }, realCwd, rules)) why = undefined
    } else if (e.tool === 'Bash' && typeof input.command === 'string') {
      why = worktreeAllowed(input.command, cwd, rules)
    }
    if (!why) return verdict
    count(ctx.stats.approvals, why)
    return { decision: 'allow', reason: `${$.plugin.name}: ${why}` }
  })

}
