// La ruta real de un fichero (enlaces simbólicos resueltos), para no aprobar un enlace que salga de la carpeta.

import type { EngineInterface } from 'claude-code'

/** Carpetas que como mucho se suben al resolver la ruta real de un fichero. */
const REALPATH_MAX_DEPTH = 64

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
export async function realPathOf($: EngineInterface, path: string): Promise<string | undefined> {
  for (let p = path, i = 0; p && p !== '/' && i < REALPATH_MAX_DEPTH; p = p.slice(0, p.lastIndexOf('/')) || '/', i++) {
    const st = await $.fs.stat(p, { resolve: true }).catch(() => undefined)
    if (st) return st.realPath === undefined || st.isLink && st.realPath === p ? undefined : st.realPath + path.slice(p.length)
    if (await isListed($, p)) return undefined
  }
  return undefined
}
