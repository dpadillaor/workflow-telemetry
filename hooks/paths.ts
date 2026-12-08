// Rutas: normalizar y saber en qué repo o carpeta cae una.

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

export function inside(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`)
}
