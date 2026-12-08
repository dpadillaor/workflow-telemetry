// El selector de agente de Calls, Slowest y Groups (`◀ All ▶`): uno solo para las tres pestañas, en un
// marco como la leyenda del árbol y a todo el ancho, con ◀ pegado a la izquierda y ▶ a la derecha para
// que no se muevan bajo el ratón. `,` y `.` hacen lo mismo que las flechas.

import type { EngineInterface, RenderInput } from 'claude-code'

import type { AgentFilter } from '../../types'
import { FRAME, FRAME_W, fitName, textWidth } from './format'
import { cycleAgentFilter } from './panel-state'

/** Las flechas y sus huecos (`◀ ` y ` ▶`), y lo que el motor pinta delante de cada una por su atajo (`,: `). */
const ARROWS_W = 4
const HOTKEY_W = 3
/** Las filas del selector: la suya y las dos del marco; en compacto, una sin marco. */
export const FILTER_ROWS = 3
export const COMPACT_FILTER_ROWS = 1
/** Con menos filas que esto en el panel, el selector va compacto (sin marco). */
export const COMPACT_BELOW_ROWS = 10

/** Cuántas filas ocupa el selector: ninguna si no se enseña (solo hay main), 1 en compacto, 3 con marco. */
export function filterRows(f: AgentFilter, compact: boolean): number {
  return !showsFilter(f) ? 0 : compact ? COMPACT_FILTER_ROWS : FILTER_ROWS
}

/** Con un solo agente (main), All y main enseñan lo mismo: no hay selector. */
export function showsFilter(f: AgentFilter): boolean {
  return f.agents.length > 1
}

/** El ancho del nombre a `columns`: lo que dejan el marco (si lo hay) y las flechas, igual para todos los agentes. */
export function choiceWidth(columns: number, compact = false): number {
  return Math.max(1, columns - (compact ? 0 : FRAME_W) - ARROWS_W - 2 * HOTKEY_W)
}

/**
 * El texto del selector: `All`, o el nombre del agente (recortado con «…») y su posición,
 * `builder (2/5)`; rellenado con espacios hasta `choiceWidth`.
 */
export function agentChoice(f: AgentFilter, columns: number, compact = false): string {
  const width = choiceWidth(columns, compact)
  const at = f.agentId === undefined ? -1 : f.agents.findIndex(a => a.id === f.agentId)
  const a = f.agents[at]
  const pos = a ? ` (${at + 1}/${f.agents.length})` : ''
  const text = a ? `${fitName(a.label, width - textWidth(pos), 2)}${pos}` : 'All'
  return text + ' '.repeat(Math.max(0, width - textWidth(text)))
}

/**
 * El selector: enmarcado, o en compacto una sola fila sin marco (con poco alto), siempre a todo el ancho
 * con ◀ a la izquierda y ▶ a la derecha. Sus botones: `filter:prev` (`,`) y `filter:next` (`.`).
 */
export function renderAgentFilter($: EngineInterface, e: RenderInput, f: AgentFilter, o: { columns: number; compact: boolean }) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const ids = f.agents.map(a => a.id)
  const frame = o.compact ? {} : FRAME
  return (
    <Box key="filter" {...frame} flexDirection="row">
      <Button key="filter:prev" hotkey="," plain onPress={() => cycleAgentFilter($, ids, -1)}>
        <Text dimColor>◀ </Text>
      </Button>
      <Box flexGrow={1} flexShrink={1} overflow="hidden">
        <Text bold wrap="truncate-end">{agentChoice(f, o.columns, o.compact)}</Text>
      </Box>
      <Button key="filter:next" hotkey="." plain onPress={() => cycleAgentFilter($, ids, 1)}>
        <Text dimColor> ▶</Text>
      </Button>
    </Box>
  )
}
