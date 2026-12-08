// Formatos del panel: tiempo, barra, color de estado, anchos de columna y recorte de nombres.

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

/** Como mínimo se ven estos caracteres del nombre, aunque el panel sea muy estrecho. */
export const MIN_NAME = 6

/**
 * Recorta un nombre para que, con «…», quepa en `room` columnas (un emoji o un carácter CJK ocupa
 * dos; una marca combinante, ninguna); nunca a menos de `min` columnas (MIN_NAME si no se dice).
 */
export function fitName(name: string, room: number, min = MIN_NAME): string {
  const max = Math.max(min, room)
  if (textWidth(name) <= max) return name
  let out = ''
  let used = 0
  for (const c of cells(name)) {
    if (used + c.width > max - 1) break
    out += c.text
    used += c.width
  }
  return `${out}…`
}

/** Columnas de ancho fijo a la derecha de cada fila (el motor alinea, sea cual sea el ancho de los emojis). */
export const ICON_W = 3
/** `999·999✦` y un hueco: igual en todas las líneas, para que se alinee. */
export const CALLS_W = 9
export const TIME_W = 8
export const PCT_W = 6
export const BAR_W = 9

/** Las llamadas de una categoría o parte: el número solo (`12`); nada si no se cuentan. */
export function callsText(calls: number | undefined): string {
  return calls ? String(calls) : ''
}

/** Marca de las peticiones que trajeron razonamiento: `42·25✦`. */
export const REASONED_MARK = '✦'

/** La parte atenuada de Thinking tras sus peticiones: `·25✦`. */
export function reasonedText(reasoned: number): string {
  return `·${reasoned}${REASONED_MARK}`
}

/** La primera sub-fila de Thinking desplegado, en palabras: `42 requests · 25 reasoned · avg 11s`. */
export function requestsSummary(requests: number, reasoned: number, avgMs: number): string {
  return `${requests} requests · ${reasoned} reasoned · avg ${shortDuration(avgMs)}`
}

/** Hora local de reloj, `14:05`. */
export function hhmm(at: number): string {
  const d = new Date(at)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Como el reloj, pero de una hora en adelante sin segundos: «4:10», «1h02». Cabe en 6 hasta 99 h. */
export function compactClock(ms: number): string {
  const m = Math.floor(Math.round(ms / 1000) / 60)
  return m < 60 ? clock(ms) : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`
}

/** Una duración corta: «2.4s», «11s»; de un minuto en adelante «1:05», y de una hora «1h02». */
export function shortDuration(ms: number): string {
  if (ms < 9_950) return `${(ms / 1000).toFixed(1)}s`
  if (ms < 59_500) return `${Math.round(ms / 1000)}s`
  return compactClock(ms)
}

/**
 * Cuántas de `total` filas se ven en `rows` y cuántas quedan fuera: si no caben todas, la última
 * fila se reserva para «… N more», así el corte nunca es silencioso.
 */
export function fitRows(total: number, rows: number | undefined): { shown: number; more: number } {
  if (rows === undefined || total <= rows) return { shown: total, more: 0 }
  const shown = Math.max(0, rows - 1)
  return { shown, more: total - shown }
}

/** La fila que dice cuántas no caben. */
export function moreText(more: number): string {
  return `… ${more} more`
}

/** El marco de la leyenda del árbol y del selector de Groups: borde redondeado atenuado, un hueco a cada lado. */
export const FRAME = { borderStyle: 'round', borderDimColor: true, paddingX: 1 } as const
/** Lo que el marco quita al ancho de dentro: borde y hueco a cada lado. */
export const FRAME_W = 4
