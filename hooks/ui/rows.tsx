// Las filas del árbol del panel: agente, categoría (con lo que se ve al desplegarla) y tokens.
// Cada fila cabe en una línea: si al nombre no le queda ni una columna más «…», se quitan
// primero la barra y después la columna de llamadas (rowLayout).

import type { EngineInterface, RenderChildren, RenderInput } from 'claude-code'

import type { Part, TreeLine } from '../../types'
import { toggleMark } from './collapse'
import { BAR_W, CALLS_W, ICON_W, MIN_NAME, PCT_W, TIME_W, bar, callsText, clock, compactTokens, fitName, reasonedText, requestsSummary, statusColor, statusIcon, textWidth } from './format'
import { collapseCategories, expandKey, openCount, toggleAgent, toggleCategory } from './panel-state'

/** Flecha y punto de estado de un agente: dos columnas cada uno. */
const TOGGLE_W = 2

/** Qué columnas opcionales caben en una fila. */
export type RowLayout = { bar: boolean; calls: boolean }

/**
 * Con `free` columnas para el nombre, las llamadas y la barra: el nombre necesita al menos 2 (una
 * letra y «…»). Si no las tiene, se quita la barra; si aún no, también las llamadas.
 */
export function rowLayout(free: number, hasCalls = true): RowLayout {
  const calls = hasCalls ? CALLS_W : 0
  if (free - calls - BAR_W >= 2) return { bar: true, calls: hasCalls }
  if (free - calls >= 2) return { bar: false, calls: hasCalls }
  return { bar: false, calls: false }
}

/** Columnas para nombre, llamadas y barra en una línea de categoría (o de una de sus partes). */
function categoryFree(l: TreeLine, columns: number): number {
  return columns - textWidth(l.branch) - ICON_W - TIME_W - PCT_W
}

/** Si una línea de Thinking enseña su número de razonadas (la leyenda explica entonces el `✦`). */
export function showsReasoned(l: TreeLine, columns: number): boolean {
  return l.kind === 'cat' && !!l.calls && l.reasoned !== undefined && rowLayout(categoryFree(l, columns)).calls
}

function splitIcon(label: string): [string, string] {
  const cut = label.indexOf(' ')
  return cut > 0 ? [label.slice(0, cut), label.slice(cut + 1)] : ['', label]
}

const MODEL_COLOR: [RegExp, string][] = [
  [/^Opu/, 'planMode'],
  [/^Son/, 'suggestion'],
  [/^Hak/, 'success'],
  [/^Fab/, 'warning'],
]

export function modelColor(model: string): string | undefined {
  return MODEL_COLOR.find(([re]) => re.test(model))?.[1]
}

function agentColor(l: TreeLine): string | undefined {
  return l.depth === 0 || l.status === 'running' || l.status === 'waiting' ? 'claude' : undefined
}

export type RowContext = {
  columns: number
  collapsed: ReadonlySet<string>
  expanded: ReadonlySet<string>
}

/** El dibujante de filas del árbol: cada línea da una fila, o varias si es una categoría desplegada. */
export function treeRows($: EngineInterface, e: RenderInput, ctx: RowContext) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const { columns, collapsed, expanded } = ctx

  const branch = (l: TreeLine) => (
    <Box flexShrink={0}>
      <Text dimColor>{l.branch}</Text>
    </Box>
  )

  /**
   * La rama de la primera categoría de un agente: en el hueco tras la línea del árbol (debajo del punto
   * de estado) va un `−` que pliega todas sus categorías desplegadas. Sin ninguna, un espacio: la rama
   * ocupa siempre lo mismo y nada se mueve al aparecer o desaparecer.
   */
  const catBranch = (l: TreeLine) => {
    const owner = l.owner
    if (!l.first || owner === undefined) return branch(l)
    return (
      <Box flexShrink={0} flexDirection="row">
        <Text dimColor>{l.branch.slice(0, -2)}</Text>
        {openCount(expanded, owner) > 0 ? (
          <Button key={`fold:${owner}`} plain onPress={() => collapseCategories($, owner)}>
            <Text dimColor>−</Text>
          </Button>
        ) : (
          <Text> </Text>
        )}
        <Text> </Text>
      </Box>
    )
  }

  /** Tiempo, % y barra en columnas de ancho fijo: el motor alinea, sea cual sea el ancho de los emojis. */
  const cells = (l: TreeLine, showBar: boolean) => [
    <Box width={TIME_W} flexShrink={0} justifyContent="flex-end">
      <Text dimColor>{clock(l.ms)}</Text>
    </Box>,
    <Box width={PCT_W} flexShrink={0} justifyContent="flex-end">
      <Text dimColor>{`${Math.round(l.share * 100)}%`}</Text>
    </Box>,
    showBar ? (
      <Box width={BAR_W} flexShrink={0} justifyContent="flex-end">
        <Text color="subtle" dimColor>{bar(l.share, BAR_W - 1)}</Text>
      </Box>
    ) : null,
  ]

  /** La columna de llamadas justo antes del tiempo; en Thinking `42·25✦`, con lo que razonó atenuado. */
  const callsCell = (calls: number | undefined, reasoned?: number) => (
    <Box width={CALLS_W} flexShrink={0} justifyContent="flex-end">
      <Text>{callsText(calls)}</Text>
      {calls && reasoned !== undefined ? <Text dimColor>{reasonedText(reasoned)}</Text> : null}
    </Box>
  )

  /**
   * Nombre y lo que lleva esperando de un agente. El nombre se recorta a mano con «…» al ancho que
   * queda: dentro de un botón el recorte del motor no actúa y la fila pasaría a dos líneas.
   */
  const agentName = (l: TreeLine, budget: number, isDone: boolean) => {
    let waitText =
      l.status === 'asking' ? `  Waiting for you ${clock(l.askingMs ?? 0)}` : l.status === 'queued' ? `  Queued (lock) ${clock(l.queuedMs ?? 0)}` : ''
    const waitColor = l.status === 'asking' ? statusColor('asking') : statusColor('queued')
    // Con aviso de espera, el nombre cede su mínimo (se ve lo que quepa, al menos «x…») para que la fila
    // siga en una línea; si ni eso cabe, se quita el aviso: el color del punto ya dice que espera.
    if (waitText && budget - waitText.length < 2) waitText = ''
    const room = budget - waitText.length
    return (
      <Text wrap="truncate-end">
        <Text bold dimColor={isDone} color={agentColor(l)}>{fitName(l.label, room, waitText ? 2 : Math.min(MIN_NAME, Math.max(2, budget)))}</Text>
        {waitText ? <Text color={waitColor}>{waitText}</Text> : null}
      </Text>
    )
  }

  /**
   * Un agente: la fila entera (salvo su rama y su tiempo) es un botón sin marco que lo pliega.
   * Dentro de un botón solo caben textos: flecha y punto de estado van en texto de ancho fijo
   * (2 + 2 columnas) y el 🤖 ocupa las 3 de la columna de iconos, así el nombre empieza donde el
   * de sus categorías. Un agente no lleva % ni barra: en ese hueco va su modelo.
   */
  const agentRow = (l: TreeLine) => {
    const id = l.id ?? l.label
    const isDone = l.depth > 0 && (l.status === 'done' || l.status === 'failed')
    const free = columns - textWidth(l.branch) - TOGGLE_W - 2 - ICON_W - TIME_W - PCT_W
    // «Calls», título de la columna de llamadas de sus categorías: solo en main (arriba del todo). En
    // cada agente se repetiría y le quitaría al nombre de cada subagente el ancho de la columna.
    // Mientras main espera (a ti o a un lock) cede su sitio al aviso, que importa más.
    const hasHeader = l.depth === 0 && l.status !== 'asking' && l.status !== 'queued'
    const layout = rowLayout(free, hasHeader)
    return (
      <Box flexDirection="row">
        {branch(l)}
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          <Button key={`agent:${id}`} plain onPress={() => toggleAgent($, id)}>
            <Text dimColor>{toggleMark(collapsed.has(id)).padEnd(TOGGLE_W)}</Text>
            <Text color={statusColor(l.status)}>{statusIcon(l)}</Text>
            <Text> </Text>
            <Text dimColor={isDone}>🤖</Text>
            <Text>{' '.repeat(ICON_W - 2)}</Text>
            {agentName(l, free - (layout.bar ? BAR_W : 0) - (layout.calls ? CALLS_W : 0), isDone)}
          </Button>
        </Box>
        {layout.calls ? (
          <Box width={CALLS_W} flexShrink={0} justifyContent="flex-end">
            <Text dimColor>Calls</Text>
          </Box>
        ) : null}
        <Box width={TIME_W} flexShrink={0} justifyContent="flex-end">
          <Text bold dimColor={isDone}>{clock(l.ms)}</Text>
        </Box>
        {/* Empieza donde el primer dígito de un porcentaje de dos cifras («46%»), alineado a la derecha en PCT_W. */}
        <Box width={PCT_W + (layout.bar ? BAR_W : 0)} flexShrink={0} paddingLeft={PCT_W - 3}>
          <Text color={l.model ? modelColor(l.model) : undefined} dimColor={isDone} wrap="truncate-end">{l.model ?? ''}</Text>
        </Box>
      </Box>
    )
  }

  /**
   * Los tokens de un agente, bajo sus categorías y sin etiqueta: `≡` su contexto actual en la
   * columna del tiempo y `↓` su salida total donde van % y barra. En el color del modelo del agente,
   * el mismo que su etiqueta de modelo: se lee como suyo y se distingue de las categorías grises.
   */
  const tokensRow = (l: TreeLine) => {
    const color = l.model ? modelColor(l.model) : undefined
    const num = (n: number | undefined) => (n === undefined ? '' : compactTokens(n).padStart(4))
    return (
      <Box flexDirection="row">
        {branch(l)}
        <Box flexGrow={1} />
        <Box width={TIME_W} flexShrink={0} justifyContent="flex-end">
          <Text color={color}>{l.tokens?.context === undefined ? '' : `≡ ${num(l.tokens.context)}`}</Text>
        </Box>
        <Box width={PCT_W + BAR_W} flexShrink={0} paddingLeft={PCT_W - 3}>
          <Text color={color}>{l.tokens?.output === undefined ? '' : `↓ ${num(l.tokens.output)}`}</Text>
        </Box>
      </Box>
    )
  }

  const freeOf = (l: TreeLine) => categoryFree(l, columns)

  /** Una parte de una categoría desplegada: atenuada, con sus llamadas y su tiempo. */
  const partRow = (l: TreeLine, p: Part, key: string) => {
    const layout = rowLayout(freeOf(l))
    return (
      <Box key={key} flexDirection="row">
        {branch(l)}
        <Box width={ICON_W} flexShrink={0} />
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          <Text dimColor wrap="truncate-end">{`  ${p.name}`}</Text>
        </Box>
        {layout.calls ? callsCell(p.calls) : null}
        <Box width={TIME_W} flexShrink={0} justifyContent="flex-end">
          <Text dimColor>{clock(p.ms)}</Text>
        </Box>
        <Box width={PCT_W + (layout.bar ? BAR_W : 0)} flexShrink={0} />
      </Box>
    )
  }

  /** Lo que se ve bajo una categoría desplegada: en Thinking su resumen, y todas sus partes (sin «More»: el panel hace scroll). */
  const expansion = (l: TreeLine, owner: string, category: string) => {
    const parts = l.parts ?? []
    const indented = (key: string, child: RenderChildren) => (
      <Box key={key} flexDirection="row">
        {branch(l)}
        <Box width={ICON_W + 2} flexShrink={0} />
        {child}
      </Box>
    )
    const rows = []
    // Thinking lo dice primero en palabras: peticiones, cuántas razonaron y lo que tarda cada una.
    if (l.calls && l.reasoned !== undefined && l.avgMs !== undefined) {
      rows.push(indented(`sum:${owner}:${category}`, <Text dimColor wrap="truncate-end">{requestsSummary(l.calls, l.reasoned, l.avgMs)}</Text>))
    }
    rows.push(...parts.map((p, i) => partRow(l, p, `part:${owner}:${category}:${i}`)))
    return rows
  }

  /**
   * Una categoría: si es de verdad (no «Overhead»), icono y nombre son un botón sin marco
   * que la despliega. Dentro de un botón el recorte del motor no actúa: el nombre se recorta a mano.
   */
  const categoryRow = (l: TreeLine) => {
    const [icon, name] = splitIcon(l.label)
    const { owner, category } = l
    const layout = rowLayout(freeOf(l))
    const budget = freeOf(l) - (layout.calls ? CALLS_W : 0) - (layout.bar ? BAR_W : 0)
    const shown = fitName(name, budget, Math.min(MIN_NAME, Math.max(2, budget)))
    const pad = ' '.repeat(Math.max(1, ICON_W - textWidth(icon)))
    const line = (
      <Box flexDirection="row">
        {catBranch(l)}
        {owner !== undefined && category !== undefined ? (
          <Box flexGrow={1} flexShrink={1} overflow="hidden">
            <Button key={`cat:${owner}:${category}`} plain onPress={() => toggleCategory($, owner, category)}>
              <Text>{icon}</Text>
              <Text>{pad}</Text>
              <Text>{shown}</Text>
            </Button>
          </Box>
        ) : (
          [
            <Box width={ICON_W} flexShrink={0}>
              <Text>{icon}</Text>
            </Box>,
            <Box flexGrow={1} flexShrink={1} overflow="hidden">
              <Text wrap="truncate-end">{name}</Text>
            </Box>,
          ]
        )}
        {layout.calls ? callsCell(l.calls, l.reasoned) : null}
        {cells(l, layout.bar)}
      </Box>
    )
    const isOpen = owner !== undefined && category !== undefined && expanded.has(expandKey(owner, category))
    return isOpen && owner !== undefined && category !== undefined ? [line, ...expansion(l, owner, category)] : [line]
  }

  return (l: TreeLine) => {
    if (l.kind === 'gap') return [<Text dimColor>{l.branch}</Text>]
    if (l.kind === 'agent') return [agentRow(l)]
    if (l.kind === 'tokens') return [tokensRow(l)]
    return categoryRow(l)
  }
}
