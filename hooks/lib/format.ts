// Formatos de tiempo y barra de estado.

import type { TreeLine } from '../../types'
import type { Category } from './classify'
import { MAIN, lifeOf } from './stats'
import type { LoopStats, Stats } from './stats'

/** «4m 10s», para la barra de estado. */
export function short(ms: number): string {
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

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

export function fit(text: string, width: number): string {
  const chars = [...text]
  if (chars.length > width) return `${chars.slice(0, Math.max(0, width - 1)).join('')}…`
  return text + ' '.repeat(width - chars.length)
}

/** El estado es un punto; lo que lo distingue es su color (statusColor). */
export function statusIcon(l: TreeLine): string {
  return l.kind === 'agent' ? '● ' : ''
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

function catTotal(loops: LoopStats[], cats: Category[]): number {
  let ms = 0
  for (const l of loops) for (const [k, b] of l.tools) if (cats.some(c => k.startsWith(`bash:${c}:`))) ms += b.ms
  return ms
}

export function statusLine(s: Stats, now: number): string {
  const loops = [...s.loops.values()]
  const subs = loops.filter(l => l.id !== MAIN)
  const thinking = loops.reduce((a, l) => a + l.phases.waiting.ms + l.phases.thinking.ms + l.phases.writing.ms + l.phases.toolArgs.ms, 0)
  const main = s.loops.get(MAIN)
  const parts = [`⏱ ${short(main ? lifeOf(main, now) : 0)}`, `🧠 ${short(thinking)}`]
  if (subs.length) {
    const live = subs.filter(l => l.status === 'running').length
    parts.push(`🤖 ${short(subs.reduce((a, l) => a + lifeOf(l, now), 0))} (${subs.length}${live ? `, ${live} running` : ''})`)
  }
  const add = (label: string, cats: Category[]) => {
    const ms = catTotal(loops, cats)
    if (ms >= 1000) parts.push(`${label} ${short(ms)}`)
  }
  add('🚦', ['gate'])
  add('🧪', ['tests'])
  add('💾', ['db'])
  add('🌿', ['git', 'gh'])
  const waits = [...s.queued.values()].reduce((a, b) => a + b.calls, 0)
  if (waits) parts.push(`🔒 ${waits} queued`)
  return parts.join(' | ')
}
