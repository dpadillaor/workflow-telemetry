// El título de la sesión (el nombre de main), leído del fichero de la conversación.

import type { EngineInterface } from 'claude-code'

import { TITLE_CHUNK_BYTES, TITLE_MAX_CHUNKS, TITLE_OVERLAP_BYTES } from '../config'

/**
 * Se lee de atrás hacia delante: el último `/rename` (custom-title) gana; si no hay,
 * el que puso Claude Code (ai-title). Como mucho TITLE_MAX_CHUNKS trozos.
 */
export async function sessionTitle($: EngineInterface): Promise<string | undefined> {
  const { transcriptPath } = await $.session.info()
  if (!transcriptPath) return undefined
  let end = (await $.fs.stat(transcriptPath)).size
  let aiTitle: string | undefined
  for (let i = 0; i < TITLE_MAX_CHUNKS && end > 0; i++) {
    const offset = Math.max(0, end - TITLE_CHUNK_BYTES)
    // Se solapa un poco con el trozo siguiente para no partir una línea con el título.
    const text = await $.fs.read(transcriptPath, { offset, length: end - offset + TITLE_OVERLAP_BYTES })
    const custom = lastMatch(text, /"customTitle":"((?:[^"\\]|\\.)*)"/g)
    if (custom) return custom
    aiTitle ??= lastMatch(text, /"aiTitle":"((?:[^"\\]|\\.)*)"/g)
    end = offset
  }
  return aiTitle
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
