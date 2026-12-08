// Fases del modelo dentro de una petición (turn.step): esperar, pensar, escribir texto,
// escribir los argumentos de una herramienta. Puro: recibe trozos y el reloj, y avisa de
// cada fase cerrada; el hook decide dónde sumarla.

import { WRITE_TOOLS } from '../tools'
import { isPythonCommand } from './classify'
import type { OpenPhase, Phase } from './stats'

/** Lo que el tracker mira de cada trozo del stream (los demás campos no le importan). */
export type PhaseChunk = { kind: string; name?: string; json?: string }

/** Una fase cerrada: cuánto duró y si cuenta como una llamada (la espera inicial no). */
export type PhaseSink = (phase: Phase, ms: number, calls: number) => void

/** La fase en curso cambió (undefined: ya no hay ninguna abierta). */
export type OpenSink = (open: OpenPhase | undefined) => void

/** Hasta este tamaño se miran los argumentos de un Bash en curso: `python3 …` va al principio. */
const PYTHON_PEEK_CHARS = 512

/** Los argumentos (JSON) de un Bash ejecutan Python; si aún no parsean, se mira el texto. */
export function isPythonArgs(json: string): boolean {
  try {
    const args: unknown = JSON.parse(json)
    if (args && typeof args === 'object' && 'command' in args && typeof args.command === 'string') return isPythonCommand(args.command)
  } catch {
    // JSON incompleto: un bloque cortado.
  }
  return /\bpython\d*(\.\d+)?\s/.test(json)
}

export class PhaseTracker {
  private phase: Phase = 'waiting'
  private since: number
  /** Argumentos del bloque Bash en curso: si ejecuta Python, generarlos es escribir un script. */
  private bashJson: string | undefined

  constructor(now: number, private readonly sink: PhaseSink, private readonly onOpen?: OpenSink) {
    this.since = now
    this.onOpen?.({ phase: this.phase, since: now })
  }

  /** Un trozo del stream a la hora `now`. */
  onChunk(chunk: PhaseChunk, now: number): void {
    const k = chunk.kind
    // La cabecera de la respuesta (un trozo `engine`) cierra la espera: desde ahí el modelo
    // genera, y lo que no se ve antes del primer texto es razonamiento (omitido en Claude Code).
    if (k === 'thinking' || (k === 'engine' && this.phase === 'waiting')) this.switchTo('thinking', now)
    else if (k === 'text') this.switchTo('writing', now)
    else if (k === 'tool') {
      // Cada herramienta es un bloque nuevo: se cierra el anterior aunque sea de la misma fase.
      this.close(WRITE_TOOLS.has(chunk.name ?? '') ? 'fileWrite' : 'toolArgs', now)
      this.bashJson = chunk.name === 'Bash' ? '' : undefined
    } else if (k === 'input') {
      if (this.bashJson !== undefined) this.bashJson += chunk.json ?? ''
      if (this.phase !== 'fileWrite') this.switchTo('toolArgs', now)
      this.peekPython()
    }
  }

  /** El stream acabó (o se cortó): se cierra la fase en curso. */
  finish(now: number): void {
    this.close(this.phase, now, false)
    this.onOpen?.(undefined)
  }

  /**
   * Mientras se escribe un Bash, si ya se ve que ejecuta Python, la fase abierta cuenta como
   * escribir un script (como al cerrarse). Solo mira el principio: no repasa scripts largos.
   */
  private peekPython(): void {
    const json = this.bashJson
    if (this.phase !== 'toolArgs' || json === undefined || json.length > PYTHON_PEEK_CHARS) return
    if (isPythonArgs(json)) this.onOpen?.({ phase: 'pythonWrite', since: this.since })
  }

  private switchTo(p: Phase, now: number): void {
    if (p !== this.phase) this.close(p, now)
  }

  /** Cierra la fase en curso y abre `next` (sin avisar de ella si `isReopened` es false: el stream acabó). */
  private close(next: Phase, now: number, isReopened = true): void {
    const isPython = this.phase === 'toolArgs' && this.bashJson !== undefined && isPythonArgs(this.bashJson)
    this.sink(isPython ? 'pythonWrite' : this.phase, now - this.since, this.phase === 'waiting' ? 0 : 1)
    this.phase = next
    this.since = now
    if (isReopened) this.onOpen?.({ phase: next, since: now })
  }
}
