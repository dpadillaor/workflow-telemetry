// Semáforo entre agentes: envuelve la ejecución de un Bash pesado con coger y soltar su lock.
// No sabe nada de tiempos: quien lo registra le dice cómo nombrar al dueño y a quién avisar de la cola.

import type { On } from 'claude-code'

import { repoRootOf } from '../paths'
import { engineFiles, projectConfig } from '../project-config'
import type { ProjectSource } from '../project-config'
import { lockGroupOf, lockGroups } from './groups'
import { acquire, lockPath, release } from './lock'
import type { Held } from './lock'

/** Un lock más viejo que esto se da por abandonado (una sesión caída). */
const LOCK_STALE_MS = 20 * 60_000
/** Cada cuánto se reintenta coger un lock ocupado. */
const LOCK_POLL_MS = 500

export type LockConfig = { enabled: boolean; dir: string; timeoutMs: number }

/** Lo que el semáforo necesita de fuera. */
export type LockHooks = {
  /** Quién pide el lock, tal como lo verán los demás en la cola («builder (general-purpose) · pnpm verify»). */
  ownerOf: (agentId: string | undefined, command: string) => string
  /** Un agente entra (`isStart`) o sale de la cola: mientras espera no trabaja. */
  onQueue: (agentId: string | undefined, isStart: boolean) => void
}

/**
 * Se registra después de la telemetría, así su `tool.run` queda por dentro: la telemetría ya
 * midió el permiso y empezó a contar la herramienta, y la cola es una pausa que no cuenta.
 * `project`: el fichero del proyecto, que añade sus grupos a los de por defecto.
 */
export function registerLock(on: On, cfg: LockConfig, hooks: LockHooks, project: ProjectSource): void {
  if (!cfg.enabled) return
  on('tool.run', { tool: 'Bash' }, async ($, e, next) => {
    // Un Bash en segundo plano no toma lock: la llamada vuelve al instante.
    const group = e.run_in_background === true ? undefined : lockGroupOf(e.command, lockGroups((await projectConfig(engineFiles($), project)).locks))
    if (!group) return next(e)
    const root = repoRootOf(await $.session.root())
    let held: Held | undefined
    let isQueued = false
    try {
      const res = await acquire($, {
        path: lockPath(cfg.dir, root, group),
        owner: hooks.ownerOf(e.agentId, e.command),
        timeoutMs: cfg.timeoutMs,
        staleMs: LOCK_STALE_MS,
        pollMs: LOCK_POLL_MS,
        signal: next.signal,
        onQueued: holder => {
          isQueued = true
          hooks.onQueue(e.agentId, true)
          $.ui.toast(`🔒 ${group}: queued behind “${holder}”`)
        },
      })
      held = res.held
      if (!res.held) $.ui.toast(`🔒 ${group}: waited too long, running without the lock`)
    } finally {
      if (isQueued) hooks.onQueue(e.agentId, false)
    }
    try {
      return await next(e)
    } finally {
      await release($, held)
    }
  })
}
