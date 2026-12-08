// Formatos del panel: tiempo, barra y color de estado.

import type { TreeLine } from '../../types'

/** «4:10» o «1:04:10», alineable en columna. */
export function clock(ms: number): string {
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

export function bar(frac: number, width: number): string {
  const full = Math.round(Math.max(0, Math.min(1, frac)) * width)
  return '█'.repeat(full) + '░'.repeat(Math.max(0, width - full))
}

/** El estado de un agente es un punto; lo que lo distingue es su color (statusColor). Nada en una categoría. */
export function statusIcon(l: TreeLine): string {
  return l.kind === 'agent' ? '●' : ''
}

/** running verde · waiting amarillo · asking azul · queued morado · done gris · failed rojo. */
export function statusColor(status: TreeLine['status']): string {
  if (status === 'asking') return 'suggestion'
  if (status === 'queued') return 'merged'
  if (status === 'waiting') return 'warning'
  if (status === 'failed') return 'error'
  if (status === 'running') return 'success'
  return 'inactive'
}

/** Tokens compactos: 950, 12.3k, 161k, 1.2M (sin «.0»: 23k, 2M). */
export function compactTokens(n: number): string {
  const one = (x: number) => x.toFixed(1).replace(/\.0$/, '')
  if (n < 1000) return String(Math.round(n))
  if (n < 99_950) return `${one(n / 1000)}k`
  if (n < 999_500) return `${Math.round(n / 1000)}k`
  return `${one(n / 1_000_000)}M`
}
