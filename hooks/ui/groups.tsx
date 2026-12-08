// La pestaña Groups: cada categoría sumada de todos los agentes (cabecera con llamadas, tiempo, %
// y barra si cabe) y debajo todas sus partes, sangradas y atenuadas, con llamadas, tiempo, media y
// la más lenta. Cada fila en una línea: si no cabe, se quitan primero `max`, luego `avg` y luego el %.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { Group, GroupsView, Part } from '../../types'
import { BAR_W, CALLS_W, ICON_W, PCT_W, TIME_W, bar, callsText, clock, compactClock, compactTokens, fitRows, moreText, reasonedText, requestsSummary, shortDuration } from './format'

/** Sangrado de las partes bajo su cabecera. */
const INDENT = ICON_W + 2
/**
 * Columnas de una parte: llamadas, tiempo, `avg 2.4s` y `max 12s`. De una hora en adelante el tiempo
 * va sin segundos (`1h02`): así nunca llena su columna ni se pega a las llamadas, y `avg 1h02` cabe.
 */
const PART_CALLS_W = 6
export const PART_TIME_W = 7
export const STAT_W = 10
/** Lo menos que se deja al nombre de una cabecera o una parte. */
const MIN_ROOM = 8

/** Qué columnas caben. */
export type GroupsLayout = { max: boolean; avg: boolean; pct: boolean; bar: boolean }

/** Las columnas que caben en `columns`: se quitan `max`, luego `avg` y luego el %; la barra, si sobra sitio. */
export function groupsLayout(columns: number): GroupsLayout {
  const partRoom = (avg: boolean, max: boolean) => columns - INDENT - PART_CALLS_W - PART_TIME_W - (avg ? STAT_W : 0) - (max ? STAT_W : 0)
  const headRoom = (pct: boolean) => columns - ICON_W - CALLS_W - TIME_W - (pct ? PCT_W : 0)
  const max = partRoom(true, true) >= MIN_ROOM
  const avg = max || partRoom(true, false) >= MIN_ROOM
  const pct = avg || headRoom(true) >= MIN_ROOM
  return { max, avg, pct, bar: pct && headRoom(true) - BAR_W >= MIN_ROOM }
}

function splitIcon(label: string): [string, string] {
  const cut = label.indexOf(' ')
  return cut > 0 ? [label.slice(0, cut), label.slice(cut + 1)] : ['', label]
}

/**
 * Las filas de Groups; si se sabe el alto, como mucho `rows`: las de arriba, «… N more» si no caben
 * todas y la línea `↓` siempre al final.
 */
export function renderGroups($: EngineInterface, e: RenderInput, v: GroupsView, columns: number, rows?: number) {
  const { Box, Text } = $.ui.resolve(e)
  if (v.groups.length === 0) return [<Text dimColor>No timings yet.</Text>]
  const layout = groupsLayout(columns)
  const cell = (width: number, text: string, o: { dim?: boolean; color?: string } = {}) => (
    <Box width={width} flexShrink={0} justifyContent="flex-end">
      <Text dimColor={o.dim} color={o.color}>{text}</Text>
    </Box>
  )

  const header = (g: Group, key: string) => {
    const [icon, name] = splitIcon(g.label)
    // Thinking dice al lado, en lo que quepa, sus peticiones, cuántas razonaron y la media.
    const summary = g.reasoned !== undefined && g.calls && g.avgMs !== undefined ? `  ${requestsSummary(g.calls, g.reasoned, g.avgMs)}` : ''
    return (
      <Box key={key} flexDirection="row">
        <Box width={ICON_W} flexShrink={0}>
          <Text>{icon}</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          <Text wrap="truncate-end">
            <Text bold>{name}</Text>
            {summary ? <Text dimColor>{summary}</Text> : null}
          </Text>
        </Box>
        <Box width={CALLS_W} flexShrink={0} justifyContent="flex-end">
          <Text>{callsText(g.calls)}</Text>
          {g.calls && g.reasoned !== undefined ? <Text dimColor>{reasonedText(g.reasoned)}</Text> : null}
        </Box>
        {cell(TIME_W, clock(g.ms))}
        {layout.pct ? cell(PCT_W, `${Math.round(g.share * 100)}%`, { dim: true }) : null}
        {layout.bar ? cell(BAR_W, bar(g.share, BAR_W - 1), { dim: true, color: 'subtle' }) : null}
      </Box>
    )
  }

  const part = (p: Part, key: string) => (
    <Box key={key} flexDirection="row">
      <Box width={INDENT} flexShrink={0} />
      <Box flexGrow={1} flexShrink={1} overflow="hidden">
        <Text dimColor wrap="truncate-end">{p.name}</Text>
      </Box>
      {cell(PART_CALLS_W, callsText(p.calls), { dim: true })}
      {cell(PART_TIME_W, compactClock(p.ms), { dim: true })}
      {layout.avg ? cell(STAT_W, p.calls ? `avg ${shortDuration(averageMs(p, p.calls))}` : '', { dim: true }) : null}
      {layout.max ? cell(STAT_W, p.maxMs !== undefined ? `max ${shortDuration(p.maxMs)}` : '', { dim: true }) : null}
    </Box>
  )

  const lines = v.groups.flatMap((g, i) => [header(g, `g:${i}`), ...g.parts.map((p, j) => part(p, `p:${i}:${j}`))])
  const { shown, more } = fitRows(lines.length, rows === undefined ? undefined : rows - (v.output === undefined ? 0 : 1))
  const out = lines.slice(0, shown)
  if (more > 0) {
    out.push(
      <Box key="more" flexDirection="row">
        <Box width={INDENT} flexShrink={0} />
        <Text dimColor>{moreText(more)}</Text>
      </Box>,
    )
  }
  if (v.output !== undefined) {
    out.push(
      <Box key="tokens" flexDirection="row">
        <Box flexGrow={1} />
        <Text dimColor>{`↓ ${compactTokens(v.output)}`}</Text>
      </Box>,
    )
  }
  return out
}

/** Lo que tarda de media una llamada: su tiempo de pared entre las llamadas (sin él, el repartido). */
export function averageMs(p: Part, calls: number): number {
  return (p.wallMs ?? p.ms) / calls
}
