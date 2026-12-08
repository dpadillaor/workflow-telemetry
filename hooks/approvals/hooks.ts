// Auto-aprobación: convierte un «ask» en «allow» solo para lo que dicen las reglas; nunca toca un deny.
// Los diálogos de permiso (PermissionRequest/Denied) no van aquí sino en telemetry: allí solo
// se mide cuánto esperas, y esta parte no necesita saber nada de tiempos.

import type { On } from 'claude-code'

import { normalize } from '../paths'
import { filePathOf } from '../tools'
import { realPathOf } from './realpath'
import { fileToolAllowed, worktreeAllowed } from './rules'
import type { Rules } from './rules'

export type ApprovalsConfig = { enabled: boolean; rules: Rules }

export function registerApprovals(on: On, cfg: ApprovalsConfig): void {
  if (!cfg.enabled) return
  const { rules } = cfg
  on('tool.check', async ($, e, next) => {
    const verdict = await next(e)
    if (verdict.decision !== 'ask') return verdict
    const cwd = await $.session.cwd()
    const input = e.input as { command?: unknown }
    let why = fileToolAllowed(e.tool, e.input, cwd, rules)
    if (why) {
      // Un enlace dentro de la carpeta que apunte fuera no se aprueba.
      const real = await realPathOf($, normalize(filePathOf(e.input) ?? '', cwd))
      const realCwd = await realPathOf($, cwd)
      if (!real || !realCwd || !fileToolAllowed(e.tool, { file_path: real }, realCwd, rules)) why = undefined
    } else if (e.tool === 'Bash' && typeof input.command === 'string') {
      why = worktreeAllowed(input.command, cwd, rules)
    }
    if (!why) return verdict
    return { decision: 'allow', reason: `${$.plugin.name}: ${why}` }
  })
}
