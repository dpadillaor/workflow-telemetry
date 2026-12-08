// Las pestañas Calls y Slowest: una llamada por fila, en una línea. Columnas de ancho fijo
// (hora o duración, agente, emoji) y la etiqueta recortada con «…» al ancho que queda.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { CallRow } from '../../types'
import { fitName, hhmm, moreText, shortDuration } from './format'
import { modelColor } from './rows'

/** Columnas fijas: hora («14:05» y un hueco), agente, emoji y duración. */
const AT_W = 6
const AGENT_W = 11
const ICON_W = 3
/** La duración más larga, «1:02:03», y un hueco que la separa de la etiqueta. */
const DUR_W = 8

export type CallListKind = 'calls' | 'slowest'

/** Ancho de la etiqueta: lo que dejan las columnas fijas (en Slowest la duración va delante, sin hora). */
export function labelRoom(columns: number, kind: CallListKind): number {
  return columns - (kind === 'calls' ? AT_W : 0) - AGENT_W - ICON_W - DUR_W
}

/**
 * Calls (hora, agente, emoji, etiqueta, duración) o Slowest (duración, agente, emoji, etiqueta).
 * `rows` ya viene recortado al alto del panel; `more`, las que no caben, en una última fila.
 */
export function renderCallList($: EngineInterface, e: RenderInput, rows: readonly CallRow[], columns: number, kind: CallListKind, more = 0) {
  const { Box, Text } = $.ui.resolve(e)
  const room = labelRoom(columns, kind)
  const duration = (ms: number) => (
    <Box width={DUR_W} flexShrink={0} justifyContent="flex-end">
      <Text dimColor={kind === 'calls'} bold={kind === 'slowest'}>{shortDuration(ms)}</Text>
    </Box>
  )
  if (rows.length === 0 && more === 0) return [<Text dimColor>No calls yet.</Text>]
  const list = rows.map((r, i) => (
    <Box key={`${kind}:${i}`} flexDirection="row">
      {kind === 'calls' ? (
        <Box width={AT_W} flexShrink={0}>
          <Text dimColor>{hhmm(r.at)}</Text>
        </Box>
      ) : (
        [duration(r.ms), <Box width={1} flexShrink={0} />]
      )}
      <Box width={AGENT_W} flexShrink={0}>
        <Text color={r.model ? modelColor(r.model) : undefined} dimColor={!r.model} wrap="truncate-end">{fitName(r.agent, AGENT_W - 1, 2)}</Text>
      </Box>
      <Box width={ICON_W} flexShrink={0}>
        <Text>{r.icon}</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} overflow="hidden">
        <Text wrap="truncate-end">{fitName(r.label, room - (kind === 'slowest' ? 1 : 0), 2)}</Text>
      </Box>
      {kind === 'calls' ? duration(r.ms) : null}
    </Box>
  ))
  return more > 0 ? [...list, <Text key={`${kind}:more`} dimColor>{moreText(more)}</Text>] : list
}
