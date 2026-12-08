// El panel lateral: el árbol de agentes. La vista llega ya construida al dibujar; aquí se
// guarda solo qué agentes están plegados (cada fila de agente es un botón que lo pliega).

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { TelemetryView, TreeLine } from '../../types'
import { toggleMark, toggled, visibleLines } from './collapse'
import { bar, cells, clock, compactTokens, statusColor, statusIcon, textWidth } from './format'

export const PANE_ID = 'timings'
export const PANE_TITLE = 'Timings'

/** Los agentes plegados, por id. Por defecto ninguno: todo desplegado. */
const collapsedAtom = atom({ plugin: 'workflow-telemetry', key: 'collapsed' } as const, [] as string[])

/** Pliega o despliega un agente (desde el botón de su fila). */
export async function toggleAgent($: EngineInterface, id: string): Promise<void> {
  await update($, collapsedAtom, list => toggled(list, id))
}

/** Un /clear: todo vuelve a verse desplegado. */
export async function resetCollapsed($: EngineInterface): Promise<void> {
  await update($, collapsedAtom, () => [])
}

/** Pide que el panel vuelva a dibujarse (con la vista al día). */
export function redrawPane($: EngineInterface): void {
  try {
    $.ui.invalidate('ui.render')
  } catch {
    // Sin redibujo ahora: el siguiente cambio o tick lo pide otra vez.
  }
}

const TOGGLE_W = 2
const ICON_W = 3
const TIME_W = 8

function splitIcon(label: string): [string, string] {
  const cut = label.indexOf(' ')
  return cut > 0 ? [label.slice(0, cut), label.slice(cut + 1)] : ['', label]
}
const PCT_W = 6
/** Ancho que se supone si la superficie no dice el del panel. */
const DEFAULT_COLUMNS = 56
/** Como mínimo se ven estos caracteres del nombre, aunque el panel sea muy estrecho. */
const MIN_NAME = 6

/**
 * Recorta un nombre para que, con «…», quepa en `room` columnas (un emoji o un carácter CJK ocupa
 * dos; una marca combinante, ninguna); nunca a menos de `min` columnas (MIN_NAME si no se dice).
 */
export function fitName(name: string, room: number, min = MIN_NAME): string {
  const max = Math.max(min, room)
  if (textWidth(name) <= max) return name
  let out = ''
  let used = 0
  for (const c of cells(name)) {
    if (used + c.width > max - 1) break
    out += c.text
    used += c.width
  }
  return `${out}…`
}
const BAR_W = 9

const MODEL_COLOR: [RegExp, string][] = [
  [/^Opu/, 'planMode'],
  [/^Son/, 'suggestion'],
  [/^Hak/, 'success'],
  [/^Fab/, 'warning'],
]

function modelColor(model: string): string | undefined {
  return MODEL_COLOR.find(([re]) => re.test(model))?.[1]
}

function agentColor(l: TreeLine): string | undefined {
  return l.depth === 0 || l.status === 'running' || l.status === 'waiting' ? 'claude' : undefined
}

export async function renderPane($: EngineInterface, e: RenderInput, v: TelemetryView) {
  const { Box, Button, Text } = $.ui.resolve(e)
  const collapsed = new Set(await read($, collapsedAtom))
  // El ancho del cuerpo del panel; en una superficie que no lo da, uno de panel estrecho.
  const props = e.props as { bodyColumns?: unknown }
  const columns = typeof props.bodyColumns === 'number' ? props.bodyColumns : DEFAULT_COLUMNS

  // Columnas de ancho fijo a la derecha: el motor alinea, sea cual sea el ancho de los emojis.
  const cells = (time: string, pct: string, barText: string, o: { bold?: boolean; dim?: boolean; barColor?: string }) => [
    <Box width={TIME_W} flexShrink={0} justifyContent="flex-end">
      <Text bold={o.bold} dimColor={o.dim}>{time}</Text>
    </Box>,
    <Box width={PCT_W} flexShrink={0} justifyContent="flex-end">
      <Text dimColor>{pct}</Text>
    </Box>,
    <Box width={BAR_W} flexShrink={0} justifyContent="flex-end">
      <Text color={o.barColor} dimColor={o.dim}>{barText}</Text>
    </Box>,
  ]

  /**
   * Nombre, detalle y lo que lleva esperando: la parte de la fila que se corta si no cabe. En un
   * agente no se muestra el tipo (sobrecarga), y el nombre se recorta a mano con «…» al ancho que
   * queda: dentro de un botón el recorte del motor no actúa y la fila pasaría a dos líneas.
   */
  const nameText = (l: TreeLine, name: string, o: { isAgent: boolean; isDone: boolean }) => {
    let waitText =
      l.status === 'asking' ? `  Waiting for you ${clock(l.askingMs ?? 0)}` : l.status === 'queued' ? `  Queued (lock) ${clock(l.queuedMs ?? 0)}` : ''
    const waitColor = l.status === 'asking' ? statusColor('asking') : statusColor('queued')
    if (o.isAgent) {
      const budget = columns - textWidth(l.branch) - TOGGLE_W - 2 - ICON_W - TIME_W - PCT_W - BAR_W
      // Con aviso de espera, el nombre cede su mínimo (se ve lo que quepa, al menos «x…») para que la fila
      // siga en una línea; si ni eso cabe, se quita el aviso: el color del punto ya dice que espera.
      if (waitText && budget - waitText.length < 2) waitText = ''
      const room = budget - waitText.length
      return (
        <Text wrap="truncate-end">
          <Text bold dimColor={o.isDone} color={agentColor(l)}>{fitName(name, room, waitText ? 2 : Math.min(MIN_NAME, Math.max(2, budget)))}</Text>
          {waitText ? <Text color={waitColor}>{waitText}</Text> : null}
        </Text>
      )
    }
    return (
      <Text wrap="truncate-end">
        <Text>{name}</Text>
        {l.detail ? <Text dimColor>{`  ${l.detail}`}</Text> : null}
        {waitText ? <Text color={waitColor}>{waitText}</Text> : null}
      </Text>
    )
  }

  const branch = (l: TreeLine) => (
    <Box flexShrink={0}>
      <Text dimColor>{l.branch}</Text>
    </Box>
  )

  /**
   * Un agente: la fila entera (salvo su rama y su tiempo) es un botón sin marco que lo pliega.
   * Dentro de un botón solo caben textos: flecha y punto de estado van en texto de ancho fijo
   * (2 + 2 columnas) y el 🤖 ocupa las 3 de la columna de iconos, así el nombre empieza donde el
   * de sus categorías.
   */
  const agentRow = (l: TreeLine) => {
    const id = l.id ?? l.label
    const isDone = l.depth > 0 && (l.status === 'done' || l.status === 'failed')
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
            {nameText(l, l.label, { isAgent: true, isDone })}
          </Button>
        </Box>
        {/* Un agente no lleva % ni barra: en ese hueco, a la derecha del tiempo, va su modelo. */}
        {cells(clock(l.ms), '', '', { bold: true, dim: isDone })[0]}
        {/* Empieza donde el primer dígito de un porcentaje de dos cifras («46%»), alineado a la derecha en PCT_W. */}
        <Box width={PCT_W + BAR_W} flexShrink={0} paddingLeft={PCT_W - 3}>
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

  const row = (l: TreeLine) => {
    if (l.kind === 'gap') return <Text dimColor>{l.branch}</Text>
    if (l.kind === 'agent') return agentRow(l)
    if (l.kind === 'tokens') return tokensRow(l)
    // El icono va en su columna de ancho fijo: el texto empieza siempre en el mismo sitio.
    const [icon, name] = splitIcon(l.label)
    // Un agente no es una parte del tiempo de su padre (corre en paralelo o en
    // segundo plano): sin porcentaje ni barra. Solo las categorías los llevan.
    return (
      <Box flexDirection="row">
        {branch(l)}
        <Box width={ICON_W} flexShrink={0}>
          <Text>{icon}</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          {nameText(l, name, { isAgent: false, isDone: false })}
        </Box>
        {cells(clock(l.ms), `${Math.round(l.share * 100)}%`, bar(l.share, BAR_W - 1), { dim: true, barColor: 'subtle' })}
      </Box>
    )
  }

  // Leyenda: solo los estados que hay ahora en el panel, con una palabra cada uno.
  const shown = legendOf(v.lines)
  return (
    <Box flexDirection="column" paddingTop={1}>
      {/* La leyenda va arriba, fija: abajo se movía cada vez que el árbol crecía o se plegaba. */}
      {shown.length > 0 ? (
        <Box borderStyle="round" borderDimColor paddingX={1}>
          <Text dimColor>
            {shown.map(([status, word], i) => (
              <Text key={status}>
                {i > 0 ? '  ' : ''}
                <Text color={statusColor(status)}>●</Text> {word}
              </Text>
            ))}
          </Text>
        </Box>
      ) : null}
      {v.lines.length === 0 && <Text dimColor>No timings yet.</Text>}
      {visibleLines(v.lines, collapsed).map(row)}
    </Box>
  )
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
