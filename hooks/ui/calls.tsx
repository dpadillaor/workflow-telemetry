// Las pestañas Calls y Slowest: una llamada por fila, en una línea, con las mismas columnas fijas
// (duración, hora, agente, emoji) y la etiqueta recortada con «…» al ancho que queda. En Slowest
// la duración va delante y en negrita; la hora sirve para buscar esa llamada en la conversación.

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

/**
 * Ancho de la etiqueta: lo que dejan las columnas fijas (iguales en Calls y en Slowest). Sin la del
 * agente cuando hay uno elegido en el filtro: sería la misma en todas las filas.
 */
export function labelRoom(columns: number, showAgent = true): number {
  return columns - AT_W - (showAgent ? AGENT_W : 0) - ICON_W - DUR_W
}

/**
 * Calls: hora, agente, emoji, etiqueta y duración. Slowest: lo que tardó primero (en negrita) y
 * después la hora, agente, emoji y etiqueta.
 * `rows` ya viene recortado al alto del panel; `more`, las que no caben, en una última fila.
 * `showAgent` false (un agente elegido en el filtro): sin la columna del agente, más sitio a la etiqueta.
 */
export function renderCallList($: EngineInterface, e: RenderInput, rows: readonly CallRow[], columns: number, kind: CallListKind, more = 0, showAgent = true) {
  const { Box, Text } = $.ui.resolve(e)
  const room = labelRoom(columns, showAgent)
  const isSlowest = kind === 'slowest'
  // En Calls, la duración a la derecha y atenuada; en Slowest, lo primero, pegada a la izquierda y en negrita.
  const duration = (ms: number) => (
    <Box width={DUR_W} flexShrink={0} justifyContent={isSlowest ? 'flex-start' : 'flex-end'}>
      <Text dimColor={!isSlowest} bold={isSlowest}>{shortDuration(ms)}</Text>
    </Box>
  )
  if (rows.length === 0 && more === 0) return [<Text dimColor>No calls yet.</Text>]
  const list = rows.map((r, i) => (
    <Box key={`${kind}:${i}`} flexDirection="row">
      {isSlowest ? duration(r.ms) : null}
      <Box width={AT_W} flexShrink={0}>
        <Text dimColor>{hhmm(r.at)}</Text>
      </Box>
      {showAgent ? (
        <Box width={AGENT_W} flexShrink={0}>
          <Text color={r.model ? modelColor(r.model) : undefined} dimColor={!r.model} wrap="truncate-end">{fitName(r.agent, AGENT_W - 1, 2)}</Text>
        </Box>
      ) : null}
      <Box width={ICON_W} flexShrink={0}>
        <Text>{r.icon}</Text>
      </Box>
      <Box flexGrow={1} flexShrink={1} overflow="hidden">
        <Text wrap="truncate-end">{fitName(r.label, room, 2)}</Text>
      </Box>
      {isSlowest ? null : duration(r.ms)}
    </Box>
  ))
  return more > 0 ? [...list, <Text key={`${kind}:more`} dimColor>{moreText(more)}</Text>] : list
}
