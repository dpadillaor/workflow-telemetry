// Opciones del mod (userConfig de plugin.json) ya tipadas, y las constantes con nombre.

import type { PluginOptions } from 'claude-code'

import type { Rules } from './approvals/rules'

/** Cada cuánto se refresca el panel y se sincroniza la lista de agentes. */
export const REFRESH_MS = 2000
/** Sin forzar, el panel no se republica más de una vez por este intervalo. */
export const PUBLISH_THROTTLE_MS = 1000
/** Turnos seguidos de main que se busca el título antes de rendirse (sin título automático, `-p`…). */
export const TITLE_TRIES = 3
/** El título se lee del final de la conversación hacia atrás, en trozos de este tamaño… */
export const TITLE_CHUNK_BYTES = 2 * 1024 * 1024
/** …como mucho estos trozos (16 MB)… */
export const TITLE_MAX_CHUNKS = 8
/** …y solapados esto, para no partir la línea que lleva el título. */
export const TITLE_OVERLAP_BYTES = 4096
/** Tras /rename el título se vuelve a leer pasado este tiempo, por si aún no estaba guardado. */
export const RENAME_RELOAD_MS = 3000
/** Un lock más viejo que esto se da por abandonado (una sesión caída). */
export const LOCK_STALE_MS = 20 * 60_000
/** Cada cuánto se reintenta coger un lock ocupado. */
export const LOCK_POLL_MS = 500
/** Carpetas que como mucho se suben al resolver la ruta real de un fichero. */
export const REALPATH_MAX_DEPTH = 64
/** Palabras del prompt que nombran a un subagente sin descripción. */
export const PROMPT_HEAD_WORDS = 6
/** Lo que en pantalla redondea a 0 % (menos de esto del agente) va a «More». */
export const MIN_SHARE = 0.005

export type LockConfig = { enabled: boolean; dir: string; timeoutMs: number }
export type ApprovalsConfig = { enabled: boolean; rules: Rules }
export type Config = { openPane: boolean; approvals: ApprovalsConfig; lock: LockConfig }

const list = (v: unknown, fallback: string) =>
  String(v ?? fallback).split(',').map(s => s.trim().replace(/\/$/, '')).filter(Boolean)

export function readConfig(options: PluginOptions): Config {
  return {
    openPane: options.openPane !== false,
    approvals: {
      enabled: options.autoApprove !== false,
      rules: {
        autoDirs: list(options.autoApproveDirs, 'tooling'),
        worktreeDirs: list(options.worktreeDirs, '.claude/worktrees'),
      },
    },
    lock: {
      enabled: options.lock !== false,
      dir: String(options.lockDir ?? '/tmp'),
      timeoutMs: Number(options.lockTimeoutMinutes ?? 8) * 60_000,
    },
  }
}
