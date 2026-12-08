// Las opciones del mod (userConfig de plugin.json), leídas en la config de cada parte.
// Las constantes de cada parte viven junto a ella.

import type { PluginOptions } from 'claude-code'

import type { ApprovalsConfig } from './approvals/hooks'
import type { LockConfig } from './lock/hooks'

export type Config = { openPane: boolean; approvals: ApprovalsConfig; lock: LockConfig }

/** Una lista separada por comas, sin huecos ni `/` final. */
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
