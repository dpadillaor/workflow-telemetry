// Cómo se presenta cada agente: su nombre, su tipo y su modelo abreviado.

import { MAIN } from './stats'
import type { LoopStats } from './stats'

/** Palabras del prompt que nombran a un subagente sin descripción. */
const PROMPT_HEAD_WORDS = 6

/** Nombre de un agente: el título de la sesión en main; en un subagente su name, descripción o el inicio del prompt. */
export function nameOf(l: LoopStats, title?: string): string {
  if (l.id === MAIN) return title || 'main'
  return l.name ?? l.description ?? l.promptHead ?? l.id.slice(0, 7)
}

/** Qué clase de subagente es («general-purpose · wt»); nada en main. */
export function kindOf(l: LoopStats): string {
  if (l.id === MAIN) return ''
  return `${l.type || 'agent'}${l.isWorktree ? ' · wt' : ''}`
}

/** Nombre y tipo en una línea, para avisos (cola del semáforo). */
export function labelOf(l: LoopStats): string {
  const kind = kindOf(l)
  return kind ? `${nameOf(l)} (${kind})` : nameOf(l)
}

/** «claude-sonnet-5-5[1m]» → «sonnet 5.5»; un alias («haiku») queda tal cual. */
export function shortModel(model: string): string {
  const m = model.toLowerCase().match(/(opus|sonnet|haiku|fable)[-_ ]?(\d+)?(?:[-.](\d+))?/)
  if (!m) return model
  const [, fam, major, minor] = m
  return major ? `${fam} ${major}${minor ? `.${minor}` : ''}` : (fam ?? model)
}

const FAMILY: Record<string, string> = { opus: 'Opu', sonnet: 'Son', haiku: 'Hak', fable: 'Fab' }
const EFFORT: Record<string, string> = { low: 'Low', medium: 'Med', high: 'High', xhigh: 'XHi', max: 'Max' }

/** Etiqueta compacta para el panel: «sonnet 5.5» + medium → «Son-5.5-Med». */
export function modelTag(l: LoopStats): string | undefined {
  if (!l.model) return undefined
  const m = shortModel(l.model).match(/^(opus|sonnet|haiku|fable)(?: (.+))?$/)
  const name = m ? [FAMILY[m[1] ?? ''], m[2]].filter(Boolean).join('-') : shortModel(l.model)
  return l.effort ? `${name}-${EFFORT[l.effort] ?? l.effort}` : name
}

/** Las primeras palabras del prompt de un subagente, para nombrarlo si no tiene descripción. */
export function promptHead(prompt: string): string {
  const words = prompt.replace(/\s+/g, ' ').trim().split(' ').slice(0, PROMPT_HEAD_WORDS).join(' ')
  return words.length < prompt.trim().length ? `${words}…` : words
}
