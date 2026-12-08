import type { EngineInterface, Register } from 'claude-code'

import { classifyBash } from './lib/classify'
import { statusLine } from './lib/format'
import { acquire, lockGroupOf, lockPath, release } from './lib/locks'
import type { Held } from './lib/locks'
import { fileToolAllowed, normalize, repoRootOf, worktreeAllowed } from './lib/permissions'
import type { Rules } from './lib/permissions'
import { buildView } from './lib/view'
import { PANE_ID, PANE_TITLE, publishView, renderPane } from './pane'
import { MAIN, add, addPhase, count, labelOf, loopOf, newStats, promptHead, toolKey } from './lib/stats'
import type { LoopStats, LoopStatus, Phase, Stats } from './lib/stats'

const COMMAND = 'timings'

type Ctx = { stats: Stats; lastStatus: number; enabled: boolean }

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

/** Padre, estado, tipo y descripción de cada subagente que ya contamos, según el engine. */
async function syncAgents($: EngineInterface, ctx: Ctx): Promise<void> {
  for (const a of await $.agent.list()) {
    const l = ctx.stats.loops.get(a.id)
    if (!l) continue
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
  const ctx: Ctx = { stats: newStats(performance.now()), lastStatus: 0, enabled: options.statusLine !== false }

  // Reiniciar pone los tiempos a cero pero conserva quién es cada subagente.
  const reset = () => {
    const old = [...ctx.stats.loops.values()]
    const now = performance.now()
    ctx.stats = newStats(now)
    for (const o of old) {
      if (o.id === 'main') continue
      const l = loopOf(ctx.stats, o.id, now)
      Object.assign(l, { parentId: o.parentId, type: o.type, name: o.name, description: o.description, promptHead: o.promptHead, isWorktree: o.isWorktree, status: o.status })
      if (o.turnStartedAt !== undefined) l.turnStartedAt = now
    }
  }

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: COMMAND, description: 'Open the timings pane: per agent and subagent (/timings reset to zero it)' })
    try {
      $.clock.every(2000, () => {
        syncAgents($, ctx).catch(() => undefined)
        refresh($, ctx, true)
      })
    } catch {
      // Sin temporizador el panel se refresca igualmente con cada herramienta y turno.
    }
    refresh($, ctx, true)
    if (options.openPane !== false) $.ui.open({ id: PANE_ID, title: PANE_TITLE }).catch(() => undefined)
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE_ID }, async ($, e) => renderPane($, e))

  on('command.run', { command: COMMAND }, async ($, e) => {
    if (/^\s*reset\s*$/i.test(e.args)) {
      reset()
      refresh($, ctx, true)
      return { text: '⏱ Session timings reset.', isTextDisplayOnly: true }
    }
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
    const l = ctx.stats.loops.get(e.agentId ?? MAIN)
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
    const loop = loopOf(ctx.stats, e.agentId)
    loop.model = e.model
    loop.effort = typeof e.effort === 'string' ? e.effort : undefined
    const stream = next(e)
    let phase: Phase = 'waiting'
    let since = performance.now()
    const switchTo = (p: Phase) => {
      if (p === phase) return
      const now = performance.now()
      addPhase(loop, phase, now - since, phase === 'waiting' ? 0 : 1)
      phase = p
      since = now
    }
    try {
      for (;;) {
        const r = await stream.next()
        if (r.done) return r.value
        const k = r.value.kind
        if (k === 'thinking') switchTo('thinking')
        else if (k === 'text') switchTo('writing')
        else if (k === 'tool' || k === 'input') switchTo('toolArgs')
        yield r.value
      }
    } finally {
      addPhase(loop, phase, performance.now() - since, phase === 'waiting' ? 0 : 1)
    }
  })

  // Herramientas: tiempo de ejecución real (tras el permiso) y semáforo.
  on('tool.run', async ($, e, next) => {
    const loop: LoopStats = loopOf(ctx.stats, e.agentId)
    if (loop.id !== 'main' && !loop.isWorktree && JSON.stringify(e).includes('/.claude/worktrees/')) loop.isWorktree = true
    const command = e.tool === 'Bash' ? e.command : undefined
    const bash = command !== undefined ? classifyBash(command) : undefined
    const background = e.tool === 'Bash' && e.run_in_background === true
    const group = lockEnabled && command !== undefined && !background ? lockGroupOf(command) : undefined
    let held: Held | undefined
    if (group) {
      const root = repoRootOf(await $.session.root())
      const res = await acquire($, {
        path: lockPath(lockDir, root, group),
        owner: `${labelOf(loop)} · ${bash?.sub ?? group}`,
        timeoutMs,
        staleMs: 20 * 60_000,
        pollMs: 500,
        signal: next.signal,
        onQueued: holder => $.ui.toast(`🔒 ${group}: queued behind “${holder}”`),
      })
      held = res.held
      if (res.queued) add(ctx.stats.queued, group, res.waitedMs)
      if (!res.held) {
        ctx.stats.lockTimeouts++
        $.ui.toast(`🔒 ${group}: waited too long, running without the lock`)
      }
    }
    const start = performance.now()
    try {
      return await next(e)
    } finally {
      add(loop.tools, toolKey(e.tool, bash), performance.now() - start)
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
