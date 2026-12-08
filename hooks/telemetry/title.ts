// El título de la sesión (el nombre de main), leído del fichero de la conversación.

import type { EngineInterface } from 'claude-code'

/** El primer trozo, desde el final: Claude Code reescribe los títulos cerca del final (<15 KB). */
const FIRST_CHUNK_BYTES = 64 * 1024
/** Si ahí no hay título, se sigue hacia atrás con trozos cada vez mayores, hasta este tamaño… */
const MAX_CHUNK_BYTES = 2 * 1024 * 1024
/** …y como mucho esto en total (16 MB). */
const MAX_BYTES = 16 * 1024 * 1024
/** Cada trozo se solapa esto con el siguiente, para no partir la línea que lleva el título. */
const OVERLAP_BYTES = 4096

const CUSTOM = /"customTitle":"((?:[^"\\]|\\.)*)"/g
const AI = /"aiTitle":"((?:[^"\\]|\\.)*)"/g

/**
 * Se lee de atrás hacia delante y se para en el primer trozo con algún título: en él, el último
 * `/rename` (customTitle) gana al que puso Claude Code (aiTitle). Como mucho MAX_BYTES.
 */
export async function sessionTitle($: EngineInterface): Promise<string | undefined> {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath) return undefined
  let end = (await $.fs.stat(transcriptPath)).size
  let size = FIRST_CHUNK_BYTES
  for (let read = 0; end > 0 && read < MAX_BYTES; ) {
    const offset = Math.max(0, end - size)
    // Solape a los dos lados: Claude Code escribe customTitle justo antes de aiTitle, y si el corte
    // cae entre los dos, sin el solape hacia atrás ganaría aiTitle aunque haya un /rename.
    const from = Math.max(0, offset - OVERLAP_BYTES)
    const text = await $.fs.read(transcriptPath, { offset: from, length: end - from + OVERLAP_BYTES })
    const title = lastMatch(text, CUSTOM) ?? lastMatch(text, AI)
    if (title) return title
    read += end - offset
    end = offset
    size = Math.min(size * 8, MAX_CHUNK_BYTES)
  }
  return undefined
}

/** El último valor que casa, ya sin escapes de JSON. */
export function lastMatch(text: string, re: RegExp): string | undefined {
  let found: string | undefined
  for (const m of text.matchAll(re)) found = m[1]
  if (found === undefined) return undefined
  try {
    return JSON.parse(`"${found}"`) as string
  } catch {
    return found
  }
}
