// El panel lateral: una fila de pestañas arriba (Tree, Calls, Slowest, Groups) y debajo la que está
// activa. Cada pestaña se construye al dibujar, y solo la que se ve; lo que el panel recuerda está
// en panel-state.ts. En Tree cada fila de agente lo pliega y cada línea de categoría la despliega.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { CallRow, GroupsView, PanelView, TelemetryView, TreeLine } from '../../types'
import { renderCallList } from './calls'
import { visibleLines } from './collapse'
import { renderGroups } from './groups'
import { REASONED_MARK, fitRows, statusColor } from './format'
import { PANEL_VIEWS, readPanel, showView } from './panel-state'
import { showsReasoned, treeRows } from './rows'

export { fitName } from './format'
export { resetPanel } from './panel-state'

export const PANE_ID = 'timings'
export const PANE_TITLE = 'Timings'

/** Lo que el panel puede dibujar: cada pestaña, que solo se construye si es la que se ve. */
export type PaneSource = {
  tree: () => TelemetryView
  /** Las últimas llamadas, como mucho `limit`. */
  calls: (limit?: number) => CallRow[]
  /** Cuántas llamadas guarda el registro (para «… N more»). */
  callCount: () => number
  slowest: () => CallRow[]
  /** Groups de todos los agentes, o solo de `agentId` (si ya no existe, de todos). */
  groups: (agentId?: string) => GroupsView
}

/** Pide que el panel vuelva a dibujarse (con la vista al día). */
export function redrawPane($: EngineInterface): void {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // Sin redibujo ahora: el siguiente cambio o tick lo pide otra vez.
  }
}

/** Ancho que se supone si la superficie no dice el del panel. */
const DEFAULT_COLUMNS = 56

/** El nombre de cada pestaña, y el corto para cuando no cabe. */
const TAB_NAMES: Record<PanelView, [string, string]> = {
  tree: ['Tree', 'Tree'],
  calls: ['Calls', 'Calls'],
  slowest: ['Slowest', 'Slow'],
  groups: ['Groups', 'Grp'],
}
/**
 * Por debajo de este ancho, los nombres cortos y sin espacios: `Tree│Calls│Slow│Grp`. Cada pestaña lleva
 * su atajo (1 a 4) y el motor lo pinta delante (`1: `).
 */
export const TABS_FULL_MIN = 48

/** Los nombres de las pestañas y su separador para un ancho de panel. */
export function tabLabels(columns: number): { names: string[]; separator: string } {
  const isFull = columns >= TABS_FULL_MIN
  return { names: PANEL_VIEWS.map(v => TAB_NAMES[v][isFull ? 0 : 1]), separator: isFull ? ' │ ' : '│' }
}

/** Filas que ocupan arriba el margen y las pestañas. */
const HEADER_ROWS = 2

export async function renderPane($: EngineInterface, e: RenderInput, src: PaneSource) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const { view, collapsed, expanded, groupsAgent } = await readPanel($)
  // El ancho y el alto del cuerpo del panel; en una superficie que no los da, un panel estrecho y todo.
  const props = e.props as { bodyColumns?: unknown; scroll?: { bodyRows?: unknown } }
  const columns = typeof props.bodyColumns === 'number' ? props.bodyColumns : DEFAULT_COLUMNS
  const rows = typeof props.scroll?.bodyRows === 'number' ? Math.max(1, props.scroll.bodyRows - HEADER_ROWS) : undefined

  const { names, separator } = tabLabels(columns)
  const tabs = (
    <Box flexDirection="row">
      {PANEL_VIEWS.map((v, i) => [
        i > 0 ? <Text dimColor>{separator}</Text> : null,
        <Button key={`tab:${v}`} hotkey={String(i + 1)} plain onPress={() => showView($, v)}>
          {v === view ? <Text bold underline>{names[i]}</Text> : <Text dimColor>{names[i]}</Text>}
        </Button>,
      ])}
    </Box>
  )
  const body =
    view === 'calls' ? callList($, e, src, columns, rows)
    : view === 'slowest' ? slowestList($, e, src, columns, rows)
    // Groups, entero: si no cabe, el panel hace scroll (Calls y Slowest sí recortan con «… N more»).
    : view === 'groups' ? renderGroups($, e, src.groups(groupsAgent), columns)
    : renderTree($, e, src, { collapsed, expanded, columns })
  return (
    <Box flexDirection="column" paddingTop={1}>
      {tabs}
      {body}
    </Box>
  )
}

/** Calls: las últimas que caben y, si no caben todas, «… N more». */
function callList($: EngineInterface, e: RenderInput, src: PaneSource, columns: number, rows: number | undefined) {
  const { shown, more } = fitRows(src.callCount(), rows)
  return renderCallList($, e, src.calls(shown), columns, 'calls', more)
}

/** Slowest: las más lentas que caben y, si no caben todas, «… N more». */
function slowestList($: EngineInterface, e: RenderInput, src: PaneSource, columns: number, rows: number | undefined) {
  const all = src.slowest()
  const { shown, more } = fitRows(all.length, rows)
  return renderCallList($, e, all.slice(0, shown), columns, 'slowest', more)
}

function renderTree($: EngineInterface, e: RenderInput, src: PaneSource, o: { collapsed: ReadonlySet<string>; expanded: ReadonlySet<string>; columns: number }) {
  const { Box, Text } = $.ui.resolve(e)
  const v = src.tree()
  const row = treeRows($, e, o)

  // Leyenda: solo los estados que hay ahora en el panel, con una palabra cada uno; y `✦ reasoned`
  // si alguna línea de Thinking que se ve enseña cuántas peticiones razonaron.
  const visible = visibleLines(v.lines, o.collapsed)
  const shown = legendOf(v.lines)
  const hasReasoned = visible.some(l => showsReasoned(l, o.columns))
  return [
    // La leyenda va arriba, fija: abajo se movía cada vez que el árbol crecía o se plegaba.
    shown.length > 0 || hasReasoned ? (
      <Box borderStyle="round" borderDimColor paddingX={1}>
        <Text dimColor>
          {shown.map(([status, word], i) => (
            <Text key={status}>
              {i > 0 ? '  ' : ''}
              <Text color={statusColor(status)}>●</Text> {word}
            </Text>
          ))}
          {hasReasoned ? <Text key="reasoned">{`${shown.length > 0 ? '  ' : ''}${REASONED_MARK} reasoned`}</Text> : null}
        </Text>
      </Box>
    ) : null,
    v.lines.length === 0 ? <Text dimColor>No timings yet.</Text> : null,
    ...visible.flatMap(row),
  ]
}

/** Orden fijo de la leyenda y la palabra de cada estado. */
const LEGEND: [NonNullable<TreeLine['status']>, string][] = [
  ['running', 'working'],
  ['waiting', 'subagent'],
  ['asking', 'you'],
  ['queued', 'lock'],
  ['done', 'done'],
  ['failed', 'failed'],
]

/** Los estados de la leyenda que tiene algún agente del panel. */
export function legendOf(lines: readonly TreeLine[]): [NonNullable<TreeLine['status']>, string][] {
  const present = new Set(lines.filter(l => l.kind === 'agent').map(l => l.status))
  return LEGEND.filter(([status]) => present.has(status))
}
