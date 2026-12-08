// Semáforo entre agentes: envuelve la ejecución de un Bash pesado con coger y soltar su lock.
// Avisa a la telemetría de la cola (un agente en cola no trabaja: su cronómetro se para).

import type { On } from 'claude-code'

import { LOCK_POLL_MS, LOCK_STALE_MS } from '../config'
import type { LockConfig } from '../config'
import { repoRootOf } from '../paths'
import { classifyBash } from '../telemetry/classify'
import { lockQueued, ownerLabel } from '../telemetry/hooks'
import type { Telemetry } from '../telemetry/hooks'
import { lockGroupOf } from './groups'
import { acquire, lockPath, release } from './lock'
import type { Held } from './lock'

/**
 * Se registra después de la telemetría, así su `tool.run` queda por dentro: la telemetría ya
 * midió el permiso y empezó a contar la herramienta, y la cola es una pausa que no cuenta.
 */
export function registerLock(on: On, cfg: LockConfig, t: Telemetry): void {
  if (!cfg.enabled) return
  on('tool.run', { tool: 'Bash' }, async ($, e, next) => {
    // Un Bash en segundo plano no toma lock: la llamada vuelve al instante.
    const group = e.run_in_background === true ? undefined : lockGroupOf(e.command)
    if (!group) return next(e)
    const root = repoRootOf(await $.session.root())
    let held: Held | undefined
    let isQueued = false
    try {
      const res = await acquire($, {
        path: lockPath(cfg.dir, root, group),
        owner: `${ownerLabel(t, e.agentId)} · ${classifyBash(e.command).sub}`,
        timeoutMs: cfg.timeoutMs,
        staleMs: LOCK_STALE_MS,
        pollMs: LOCK_POLL_MS,
        signal: next.signal,
        onQueued: holder => {
          isQueued = true
          lockQueued($, t, e.agentId, true)
          $.ui.toast(`🔒 ${group}: queued behind “${holder}”`)
        },
      })
      held = res.held
      if (!res.held) $.ui.toast(`🔒 ${group}: waited too long, running without the lock`)
    } finally {
      if (isQueued) lockQueued($, t, e.agentId, false)
    }
    try {
      return await next(e)
    } finally {
      await release($, held)
    }
  })
}
