// Fases del modelo dentro de una petición (turn.step): esperar, pensar, escribir texto,
// escribir los argumentos de una herramienta. Puro: recibe trozos y el reloj, y avisa de
// cada fase cerrada; el hook decide dónde sumarla.

import { WRITE_TOOLS } from '../tools'
import { FILE_WRITERS, classifyBash, isPythonCommand } from './classify'
import type { CategoryRules } from './categories'
import type { OpenPhase, Phase } from './stats'

/** Lo que el tracker mira de cada trozo del stream (los demás campos no le importan). `id`: el tool_use_id. */
export type PhaseChunk = { kind: string; name?: string; json?: string; id?: string }

/** La llamada cuyos argumentos se generaron: su tool_use_id, la herramienta y, en un Bash, el comando entero. */
export type GeneratedCall = { id: string; name: string; command?: string }

/**
 * Una fase cerrada: cuánto duró y si cuenta como una llamada (la espera inicial no). En `fileWrite`,
 * `call` dice de qué llamada era, para sumarla a la línea de su herramienta cuando se ejecute.
 */
export type PhaseSink = (phase: Phase, ms: number, calls: number, call?: GeneratedCall) => void

/** La fase en curso cambió (undefined: ya no hay ninguna abierta). */
export type OpenSink = (open: OpenPhase | undefined) => void

/** Hasta este tamaño se miran los argumentos de un Bash en curso: `python3 …` o `cat > f` van al principio. */
const PEEK_CHARS = 512

/** El comando de los argumentos (JSON) de un Bash; undefined si aún no parsean (un bloque a medias). */
function commandOf(json: string): string | undefined {
  try {
    const args: unknown = JSON.parse(json)
    if (args && typeof args === 'object' && 'command' in args && typeof args.command === 'string') return args.command
  } catch {
    // JSON incompleto: un bloque cortado.
  }
  return undefined
}

/** Los argumentos (JSON) de un Bash ejecutan Python; si aún no parsean, se mira el texto. */
export function isPythonArgs(json: string): boolean {
  const command = commandOf(json)
  if (command !== undefined) return isPythonCommand(command)
  return /\bpython\d*(\.\d+)?\s/.test(json)
}

/**
 * Mientras el JSON está a medias, solo un comando que siempre escribe al inicio de un segmento
 * (`rm`, `mkdir`, `… | tee f`) o `sed -i`: un `>` suelto no, que al cerrar puede ser de otra línea
 * (`pnpm test > out.txt`) o ni siquiera una redirección (`echo "a > b"`).
 */
const WRITE_HINT = new RegExp(`(^|&&|\\|\\||;|\\||\\n)\\s*(${[...FILE_WRITERS, 'tee'].join('|')})\\s|(^|&&|\\|\\||;|\\||\\n)\\s*sed\\s+(\\S+\\s+)*?-i`)

/** El comando de unos argumentos a medias, hasta donde ha llegado (`\\n` ya como salto de línea). */
function partialCommand(json: string): string | undefined {
  const m = json.match(/"command"\s*:\s*"((?:[^"\\]|\\.)*)/)
  if (!m) return undefined
  try {
    return JSON.parse(`"${(m[1] ?? '').replace(/\\$/, '')}"`) as string
  } catch {
    return undefined
  }
}

/**
 * Los argumentos de un Bash escriben ficheros (y no es Python, que tiene su propia fase). Con las
 * reglas del proyecto, para que coincida con la categoría que tendrá al ejecutarse.
 */
export function isWriteArgs(json: string, rules?: CategoryRules): boolean {
  const command = commandOf(json)
  if (command !== undefined) return classifyBash(command, rules).category === 'writing'
  // A medias: la pista, y que lo que ya se ve no tenga una línea propia (`rm -rf x && pnpm install` es deps).
  const partial = partialCommand(json)
  return partial !== undefined && !isPythonArgs(json) && WRITE_HINT.test(partial) && classifyBash(partial, rules).category === 'writing'
}

export class PhaseTracker {
  private phase: Phase = 'waiting'
  private since: number
  /** Argumentos del bloque Bash en curso: si ejecuta Python, generarlos es escribir un script. */
  private bashJson: string | undefined
  /** El bloque de herramienta en curso (su tool_use_id y nombre), si el trozo trajo id. */
  private call: { id: string; name: string } | undefined

  constructor(
    now: number,
    private readonly sink: PhaseSink,
    private readonly onOpen?: OpenSink,
    /** Las reglas de categoría del proyecto, cuando ya se tienen (si no, las de por defecto). */
    private readonly rulesNow: () => CategoryRules | undefined = () => undefined,
  ) {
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
      const name = chunk.name ?? ''
      this.close(WRITE_TOOLS.has(name) ? 'fileWrite' : 'toolArgs', now, true, chunk.id ? { id: chunk.id, name } : undefined)
      this.bashJson = name === 'Bash' ? '' : undefined
    } else if (k === 'input') {
      if (this.bashJson !== undefined) this.bashJson += chunk.json ?? ''
      if (this.phase !== 'fileWrite') this.switchTo('toolArgs', now)
      this.peek()
    }
  }

  /** El stream acabó (o se cortó): se cierra la fase en curso. */
  finish(now: number): void {
    this.close(this.phase, now, false)
    this.onOpen?.(undefined)
  }

  /**
   * Mientras se escribe un Bash, si ya se ve que ejecuta Python o escribe ficheros, la fase abierta
   * cuenta como escribir un script o un fichero (como al cerrarse). Solo mira el principio: no repasa
   * scripts largos.
   */
  private peek(): void {
    const json = this.bashJson
    if (this.phase !== 'toolArgs' || json === undefined || json.length > PEEK_CHARS) return
    if (isPythonArgs(json)) this.onOpen?.({ phase: 'pythonWrite', since: this.since })
    else if (isWriteArgs(json, this.rulesNow())) this.onOpen?.({ phase: 'fileWrite', since: this.since })
  }

  /** En qué fase suma el bloque en curso: los argumentos de un Bash que ejecuta Python o escribe ficheros no son pensar. */
  private closingPhase(): Phase {
    if (this.phase !== 'toolArgs' || this.bashJson === undefined) return this.phase
    if (isPythonArgs(this.bashJson)) return 'pythonWrite'
    return isWriteArgs(this.bashJson, this.rulesNow()) ? 'fileWrite' : 'toolArgs'
  }

  private switchTo(p: Phase, now: number): void {
    if (p !== this.phase) this.close(p, now)
  }

  /**
   * Cierra la fase en curso y abre `next` (sin avisar de ella si `isReopened` es false: el stream
   * acabó). `call`: el bloque de herramienta que empieza. Abierta, la generación de un Edit/Write
   * ya dice su herramienta (`tool`); la de un Bash no, que su línea depende del comando entero.
   */
  private close(next: Phase, now: number, isReopened = true, call?: { id: string; name: string }): void {
    const phase = this.closingPhase()
    this.sink(phase, now - this.since, this.phase === 'waiting' ? 0 : 1, phase === 'fileWrite' ? this.generated() : undefined)
    this.phase = next
    this.since = now
    this.call = call
    if (isReopened) this.onOpen?.({ phase: next, since: now, tool: next === 'fileWrite' ? call?.name : undefined })
  }

  /** La llamada del bloque que se cierra, con el comando si es un Bash (ya entero al cerrar). */
  private generated(): GeneratedCall | undefined {
    if (!this.call) return undefined
    if (this.call.name !== 'Bash') return { ...this.call }
    const command = this.bashJson === undefined ? undefined : commandOf(this.bashJson)
    return command === undefined ? undefined : { ...this.call, command }
  }
}
