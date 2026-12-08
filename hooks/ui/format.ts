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

/** Anchos (East Asian Wide/Fullwidth, CJK, hangul) y pictogramas que se ven como emoji: 2 columnas. */
const WIDE = /[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{20000}-\u{3FFFD}]|\p{Emoji_Presentation}/u
/** Lo que no ocupa columna por sí solo: marcas combinantes, el ZWJ y los selectores de variante. */
const ZERO = /\p{M}|‍|[︀-️]/u

/** Un texto partido en lo que el terminal dibuja junto (letra con sus marcas, emoji con ZWJ), y sus columnas. */
export function cells(text: string): { text: string; width: number }[] {
  const out: { text: string; width: number }[] = []
  let joined = false
  for (const ch of text) {
    const last = out[out.length - 1]
    if (last && (joined || ZERO.test(ch))) {
      last.text += ch
      // Con VS16 (U+FE0F) el carácter se ve como emoji: dos columnas.
      if (ch === '️') last.width = 2
      joined = ch === '‍'
      continue
    }
    joined = false
    out.push({ text: ch, width: WIDE.test(ch) ? 2 : 1 })
  }
  return out
}

/** Columnas que ocupa un texto en el terminal. */
export function textWidth(text: string): number {
  return cells(text).reduce((n, c) => n + c.width, 0)
}
