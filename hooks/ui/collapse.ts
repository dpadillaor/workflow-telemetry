// Plegar agentes en el panel: un agente plegado deja solo su línea (sin categorías ni subagentes).
// Puro: el panel lo aplica al dibujar con los ids plegados.

import type { TreeLine } from '../../types'

/** Flecha de un agente: ▸ plegado, ▾ desplegado. */
export function toggleMark(isCollapsed: boolean): string {
  return isCollapsed ? '▸' : '▾'
}

/** Añade o quita un id de la lista de plegados. */
export function toggled(collapsed: readonly string[], id: string): string[] {
  return collapsed.includes(id) ? collapsed.filter(x => x !== id) : [...collapsed, id]
}

/**
 * Las líneas que se ven: tras un agente plegado se salta todo lo suyo, hasta el siguiente agente
 * de su nivel o de uno superior. El hueco que separa a ese agente se conserva.
 */
export function visibleLines(lines: readonly TreeLine[], collapsed: ReadonlySet<string>): TreeLine[] {
  const out: TreeLine[] = []
  /** Profundidad del agente plegado cuyo contenido se está saltando. */
  let skipping: number | undefined
  lines.forEach((l, i) => {
    if (skipping !== undefined) {
      const next = l.kind === 'gap' ? lines[i + 1] : l
      const endsHere = next?.kind === 'agent' && next.depth <= skipping
      if (!endsHere) return
      skipping = undefined
    }
    out.push(l)
    if (l.kind === 'agent' && l.id !== undefined && collapsed.has(l.id)) skipping = l.depth
  })
  return out
}
