// La pestaña Groups (bajo el selector de agente, agent-filter.tsx): cada categoría sumada (de todos los
// agentes o del elegido) con su cabecera (llamadas, tiempo, % y barra si cabe) y debajo todas sus
// partes, sangradas y atenuadas, con llamadas, tiempo, media y la más lenta. Las llamadas y el tiempo
// de la cabecera van justo encima de los de sus partes. Cada fila en una línea: si no cabe, se quitan
// primero `max`, luego `avg` y luego el %.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { Group, GroupsView, Part } from '../../types'
import { BAR_W, CALLS_W, ICON_W, PCT_W, TIME_W, bar, callsText, clock, compactClock, compactTokens, reasonedText, shortDuration } from './format'

/** Sangrado de las partes bajo su cabecera. */
const INDENT = ICON_W + 2
/**
 * Las columnas que comparten cabecera y partes, con el mismo ancho para que se alineen: las llamadas
 * (`42·25✦` en Thinking, con un hueco antes del tiempo) y el tiempo. De una hora en adelante el de las
 * partes va sin segundos (`1h02`), y `avg 1h02` cabe en STAT_W.
 */
export const GROUP_CALLS_W = CALLS_W
export const GROUP_TIME_W = TIME_W
export const STAT_W = 10
/** Lo menos que se deja al nombre de una cabecera o una parte. */
const MIN_ROOM = 8

/** Qué columnas caben. */
export type GroupsLayout = { max: boolean; avg: boolean; pct: boolean; bar: boolean }

/**
 * Lo que va a la derecha del tiempo: en la cabecera % y barra, en las partes avg y max. Ocupa lo
 * mismo en las dos (lo más ancho de ambas), así las llamadas y el tiempo caen en la misma columna.
 */
export function tailWidth(l: GroupsLayout): number {
  const head = (l.pct ? PCT_W : 0) + (l.bar ? BAR_W : 0)
  const part = (l.avg ? STAT_W : 0) + (l.max ? STAT_W : 0)
  return Math.max(head, part)
}

/** Las columnas que caben en `columns`: se quitan `max`, luego `avg` y luego el %; la barra, si sobra sitio. */
export function groupsLayout(columns: number): GroupsLayout {
  // Las partes, más sangradas, son las que menos sitio dejan al nombre.
  const fits = (l: GroupsLayout) => columns - INDENT - GROUP_CALLS_W - GROUP_TIME_W - tailWidth(l) >= MIN_ROOM
  const none: GroupsLayout = { max: false, avg: false, pct: false, bar: false }
  const steps: GroupsLayout[] = [
    { max: true, avg: true, pct: true, bar: false },
    { max: false, avg: true, pct: true, bar: false },
    { max: false, avg: false, pct: true, bar: false },
  ]
  const chosen = steps.find(fits) ?? none
  return chosen.pct && fits({ ...chosen, bar: true }) ? { ...chosen, bar: true } : chosen
}

/**
 * Dónde empieza cada columna de una fila (desde la izquierda) a `columns`: la cabecera (`group`) y sus
 * partes (`part`) solo difieren en el sangrado, así que sus llamadas y su tiempo caen en el mismo sitio.
 * El dibujo usa estos anchos.
 */
export function columnsOf(columns: number, row: 'group' | 'part'): { lead: number; callsAt: number; timeAt: number; tail: number } {
  const tail = tailWidth(groupsLayout(columns))
  const timeAt = columns - tail - GROUP_TIME_W
  return { lead: row === 'group' ? ICON_W : INDENT, callsAt: timeAt - GROUP_CALLS_W, timeAt, tail }
}

function splitIcon(label: string): [string, string] {
  const cut = label.indexOf(' ')
  return cut > 0 ? [label.slice(0, cut), label.slice(cut + 1)] : ['', label]
}

/**
 * Las filas de Groups (bajo el selector de agente, que pone el panel): todas las cabeceras con sus
 * partes (si no caben en alto, el panel hace scroll) y la línea `↓` (la salida del agente elegido, o
 * de todos) al final.
 */
export function renderGroups($: EngineInterface, e: RenderInput, v: GroupsView, columns: number) {
  const { Box, Text } = $.ui.resolve(e)
  if (v.groups.length === 0) return [<Text dimColor>No timings yet.</Text>]
  const layout = groupsLayout(columns)
  const { tail } = columnsOf(columns, 'group')
  const cell = (width: number, text: string, o: { dim?: boolean; color?: string } = {}) => (
    <Box width={width} flexShrink={0} justifyContent="flex-end">
      <Text dimColor={o.dim} color={o.color}>{text}</Text>
    </Box>
  )
  // Lo de la derecha del tiempo, pegado a él y con el mismo ancho en cabecera y partes.
  const tailBox = (first: ReturnType<typeof cell> | null, second: ReturnType<typeof cell> | null) =>
    tail > 0 ? (
      <Box width={tail} flexShrink={0} flexDirection="row">
        {first}
        {second}
      </Box>
    ) : null

  const header = (g: Group, key: string) => {
    const [icon, name] = splitIcon(g.label)
    return (
      <Box key={key} flexDirection="row">
        <Box width={columnsOf(columns, 'group').lead} flexShrink={0}>
          <Text>{icon}</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          <Text bold wrap="truncate-end">{name}</Text>
        </Box>
        <Box width={GROUP_CALLS_W} flexShrink={0} justifyContent="flex-end">
          <Text>{callsText(g.calls)}</Text>
          {g.calls && g.reasoned !== undefined ? <Text dimColor>{reasonedText(g.reasoned)}</Text> : null}
        </Box>
        {cell(GROUP_TIME_W, clock(g.ms))}
        {tailBox(
          layout.pct ? cell(PCT_W, `${Math.round(g.share * 100)}%`, { dim: true }) : null,
          layout.bar ? cell(BAR_W, bar(g.share, BAR_W - 1), { dim: true, color: 'subtle' }) : null,
        )}
      </Box>
    )
  }

  const part = (p: Part, key: string) => (
    <Box key={key} flexDirection="row">
      <Box width={columnsOf(columns, 'part').lead} flexShrink={0} />
      <Box flexGrow={1} flexShrink={1} overflow="hidden">
        <Text dimColor wrap="truncate-end">{p.name}</Text>
      </Box>
      {cell(GROUP_CALLS_W, callsText(p.calls), { dim: true })}
      {cell(GROUP_TIME_W, compactClock(p.ms), { dim: true })}
      {tailBox(
        layout.avg ? cell(STAT_W, p.calls ? `avg ${shortDuration(averageMs(p, p.calls))}` : '', { dim: true }) : null,
        layout.max ? cell(STAT_W, p.maxMs !== undefined ? `max ${shortDuration(p.maxMs)}` : '', { dim: true }) : null,
      )}
    </Box>
  )

  const out = [...v.groups.flatMap((g, i) => [header(g, `g:${i}`), ...g.parts.map((p, j) => part(p, `p:${i}:${j}`))])]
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
