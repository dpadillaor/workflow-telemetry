// Reglas de auto-aprobación: puras, sin $; approvals/hooks.ts las conecta a tool.check.

import { inside, normalize, repoRootOf } from '../paths'
import { FILE_TOOLS, filePathOf } from '../tools'

export type Rules = {
  /** Carpetas del repo (relativas) donde leer y editar se aprueba solo. */
  autoDirs: readonly string[]
  /** Carpetas (relativas al repo, o absolutas) donde `git worktree remove` se aprueba. */
  worktreeDirs: readonly string[]
}

/** Raíces donde vale `autoDirs`: el repo y cada worktree bajo `.claude/worktrees/`. */
function rootsFor(path: string, root: string): string[] {
  const roots = [root]
  const m = path.slice(root.length).match(/^\/\.claude\/worktrees\/[^/]+/)
  if (m) roots.push(root + m[0])
  return roots
}

export function fileToolAllowed(tool: string, input: unknown, cwd: string, rules: Rules): string | undefined {
  // Glob y Grep quedan fuera (FILE_TOOLS): su patrón puede salir de la carpeta (`../**`).
  const raw = FILE_TOOLS.has(tool) ? filePathOf(input) : undefined
  if (raw === undefined) return undefined
  const root = repoRootOf(cwd)
  const path = normalize(raw, cwd)
  for (const r of rootsFor(path, root)) {
    for (const d of rules.autoDirs) {
      if (inside(path, normalize(d, r))) return `${tool} in ${d}/`
    }
  }
  return undefined
}

// Solo palabras sin nada que la shell expanda o recorte: sin comillas, `~`, comodines, `\`, `$`…
const SAFE_WORD = /^[A-Za-z0-9._/=-]+$/

/** `git worktree list` / `git worktree remove [--force|-f] <ruta>` dentro de las carpetas permitidas. */
export function worktreeAllowed(command: string, cwd: string, rules: Rules): string | undefined {
  const t = command.trim().split(/[ \t]+/)
  if (!t.every(w => SAFE_WORD.test(w))) return undefined
  if (t[0] !== 'git') return undefined
  let i = 1
  let base = cwd
  const dirArg = t[i + 1]
  if (t[i] === '-C' && dirArg) {
    base = normalize(dirArg, cwd)
    i += 2
  }
  if (t[i] !== 'worktree') return undefined
  const verb = t[i + 1]
  const args = t.slice(i + 2)
  if (verb === 'list') return args.every(a => a.startsWith('-')) ? 'git worktree list' : undefined
  if (verb !== 'remove') return undefined
  const paths = args.filter(a => a !== '--force' && a !== '-f')
  const only = paths[0]
  if (paths.length !== 1 || only === undefined || only.startsWith('-')) return undefined
  const target = normalize(only, base)
  const root = repoRootOf(cwd)
  const ok = rules.worktreeDirs.some(d => {
    const dir = normalize(d, root)
    return target !== dir && inside(target, dir)
  })
  return ok ? 'git worktree remove' : undefined
}
