// El panel lateral: una fila de pestañas arriba (Tree, Calls, Slowest, Groups) y debajo la que está
// activa. Cada pestaña se construye al dibujar, y solo la que se ve; lo que el panel recuerda está
// en panel-state.ts. En Tree cada fila de agente lo pliega y cada línea de categoría la despliega.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { AgentFilter, CallRow, GroupsView, PanelView, TelemetryView, TreeLine } from '../../types'
import { COMPACT_BELOW_ROWS, filterRows, renderAgentFilter, showsFilter } from './agent-filter'
import { renderCallList } from './calls'
import { visibleLines } from './collapse'
import { renderGroups } from './groups'
import { FRAME, REASONED_MARK, fitRows, statusColor, textWidth } from './format'
import { PANEL_VIEWS, readPanel, showView } from './panel-state'
import { showsReasoned, treeRows } from './rows'

export { fitName } from './format'
export { resetPanel } from './panel-state'

export const PANE_ID = 'timings'
export const PANE_TITLE = 'Timings'

/** Lo que el panel puede dibujar: cada pestaña, que solo se construye si es la que se ve. */
export type PaneSource = {
  tree: () => TelemetryView
  /** El filtro por agente: los agentes y el elegido, si aún existe (`agentId` es lo guardado). */
  agentFilter: (agentId?: string) => AgentFilter
  /** Las últimas llamadas de todos (o de `agentId`), como mucho `limit`. */
  calls: (limit?: number, agentId?: string) => CallRow[]
  /** Cuántas llamadas guarda el registro de todos (o de `agentId`), para «… N more». */
  callCount: (agentId?: string) => number
  /** Las más lentas de todos (o de `agentId`). */
  slowest: (agentId?: string) => CallRow[]
  /** Groups de todos los agentes, o solo de `agentId`. */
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
/** Lo que el motor pinta delante de una pestaña con atajo: `1: `. */
const TAB_HOTKEY_W = 3

/** Cómo se dibujan las pestañas: nombres, separador y si llevan su atajo (1 a 4). */
export type TabLabels = { names: string[]; separator: string; hotkeys: boolean }

/** Lo que ocupa una fila de pestañas, con lo que el motor pinta por cada atajo. */
export function tabsWidth(t: TabLabels): number {
  const names = t.names.reduce((n, x) => n + textWidth(x), 0)
  return names + textWidth(t.separator) * (t.names.length - 1) + (t.hotkeys ? TAB_HOTKEY_W * t.names.length : 0)
}

/**
 * Las pestañas para un ancho de panel: la primera forma que cabe, de más a menos completa. Nombres
 * largos con ` │ `; cortos con `│`; cortos sin separador; y, si aun así no caben, sin los atajos de
 * pestaña (lo que el motor pinta por ellos no cabría; se cambia con un clic).
 */
export function tabLabels(columns: number): TabLabels {
  const full = PANEL_VIEWS.map(v => TAB_NAMES[v][0])
  const short = PANEL_VIEWS.map(v => TAB_NAMES[v][1])
  const forms: TabLabels[] = [
    { names: full, separator: ' │ ', hotkeys: true },
    { names: short, separator: '│', hotkeys: true },
    { names: short, separator: '', hotkeys: true },
    { names: short, separator: '│', hotkeys: false },
  ]
  return forms.find(f => tabsWidth(f) <= columns) ?? { names: short, separator: '', hotkeys: false }
}

/**
 * Filas que ocupan arriba el margen y las pestañas. Lo que va debajo en Tree (la leyenda) y en Groups
 * (el selector, en su marco de 3 filas) no cuenta: esas pestañas no se recortan al alto, hacen scroll.
 */
const HEADER_ROWS = 2

export async function renderPane($: EngineInterface, e: RenderInput, src: PaneSource) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const { view, collapsed, expanded, agentFilter } = await readPanel($)
  // El ancho y el alto del cuerpo del panel; en una superficie que no los da, un panel estrecho y todo.
  const props = e.props as { bodyColumns?: unknown; scroll?: { bodyRows?: unknown } }
  const columns = typeof props.bodyColumns === 'number' ? props.bodyColumns : DEFAULT_COLUMNS
  const rows = typeof props.scroll?.bodyRows === 'number' ? Math.max(1, props.scroll.bodyRows - HEADER_ROWS) : undefined

  const { names, separator, hotkeys } = tabLabels(columns)
  const tabs = (
    <Box flexDirection="row">
      {PANEL_VIEWS.map((v, i) => [
        i > 0 && separator ? <Text dimColor>{separator}</Text> : null,
        <Button key={`tab:${v}`} hotkey={hotkeys ? String(i + 1) : undefined} plain onPress={() => showView($, v)}>
          {v === view ? <Text bold underline>{names[i]}</Text> : <Text dimColor>{names[i]}</Text>}
        </Button>,
      ])}
    </Box>
  )
  // Calls, Slowest y Groups comparten el selector de agente, arriba (si hay más de uno; compacto con
  // poco alto); las listas caben en lo que deja.
  const filter = view === 'tree' ? undefined : src.agentFilter(agentFilter)
  const compact = typeof props.scroll?.bodyRows === 'number' && props.scroll.bodyRows < COMPACT_BELOW_ROWS
  const listRows = rows === undefined || !filter ? rows : Math.max(1, rows - filterRows(filter, compact))
  const body = !filter
    ? renderTree($, e, src, { collapsed, expanded, columns })
    : [
        showsFilter(filter) ? renderAgentFilter($, e, filter, { columns, compact }) : null,
        ...(view === 'calls' ? callList($, e, src, columns, listRows, filter.agentId)
        : view === 'slowest' ? slowestList($, e, src, columns, listRows, filter.agentId)
        // Groups, entero: si no cabe, el panel hace scroll (Calls y Slowest sí recortan con «… N more»).
        : renderGroups($, e, src.groups(filter.agentId), columns)),
      ]
  return (
    <Box flexDirection="column" paddingTop={1}>
      {tabs}
      {body}
    </Box>
  )
}

/** Calls: las últimas (de todos o de `agentId`) que caben y, si no caben todas, «… N more». */
function callList($: EngineInterface, e: RenderInput, src: PaneSource, columns: number, rows: number | undefined, agentId: string | undefined) {
  const { shown, more } = fitRows(src.callCount(agentId), rows)
  return renderCallList($, e, src.calls(shown, agentId), columns, 'calls', more, agentId === undefined)
}

/** Slowest: las más lentas (de todos o de `agentId`) que caben y, si no caben todas, «… N more». */
function slowestList($: EngineInterface, e: RenderInput, src: PaneSource, columns: number, rows: number | undefined, agentId: string | undefined) {
  const all = src.slowest(agentId)
  const { shown, more } = fitRows(all.length, rows)
  return renderCallList($, e, all.slice(0, shown), columns, 'slowest', more, agentId === undefined)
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
      <Box {...FRAME}>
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
