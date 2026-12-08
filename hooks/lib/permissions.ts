// Reglas de auto-aprobación: puras, sin $; register.ts las conecta a tool.check.

export type Rules = {
  /** Carpetas del repo (relativas) donde leer y editar se aprueba solo. */
  autoDirs: readonly string[]
  /** Carpetas (relativas al repo, o absolutas) donde `git worktree remove` se aprueba. */
  worktreeDirs: readonly string[]
}

// Glob y Grep quedan fuera: su patrón puede salir de la carpeta (`../**`).
const FILE_TOOLS = new Set(['Read', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** Normaliza una ruta absoluta o relativa a `cwd`, resolviendo `.` y `..`. */
export function normalize(path: string, cwd: string): string {
  const abs = path.startsWith('/') ? path : `${cwd.replace(/\/$/, '')}/${path}`
  const out: string[] = []
  for (const part of abs.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return `/${out.join('/')}`
}

/** La raíz del repo principal, aunque la sesión corra dentro de un worktree. */
export function repoRootOf(dir: string): string {
  const i = dir.indexOf('/.claude/worktrees/')
  return i >= 0 ? dir.slice(0, i) : dir.replace(/\/$/, '')
}

function inside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`)
}

/** Raíces donde vale `autoDirs`: el repo y cada worktree bajo `.claude/worktrees/`. */
function rootsFor(path: string, root: string): string[] {
  const roots = [root]
  const m = path.slice(root.length).match(/^\/\.claude\/worktrees\/[^/]+/)
  if (m) roots.push(root + m[0])
  return roots
}

export function fileToolAllowed(tool: string, input: unknown, cwd: string, rules: Rules): string | undefined {
  if (!FILE_TOOLS.has(tool) || typeof input !== 'object' || input === null) return undefined
  const rec = input as Record<string, unknown>
  const raw = rec.file_path ?? rec.notebook_path
  if (typeof raw !== 'string' || raw === '') return undefined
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
