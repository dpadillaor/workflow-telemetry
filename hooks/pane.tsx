// El panel lateral: el árbol de agentes, leído de la instantánea del atom.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { TelemetryView, TreeLine } from '../types'
import { bar, clock, statusColor, statusIcon } from './lib/format'
import { EMPTY_VIEW } from './lib/view'

export const PANE_ID = 'timings'
export const PANE_TITLE = 'Timings'

// Cambia la etiqueta si cambia la forma de TelemetryView.
const viewAtom = atom({ plugin: 'workflow-telemetry', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-8' })

export async function publishView($: EngineInterface, view: TelemetryView): Promise<void> {
  await update($, viewAtom, () => view)
}

const STATUS_W = 2
const ICON_W = 3
const TIME_W = 8

function splitIcon(label: string): [string, string] {
  const cut = label.indexOf(' ')
  return cut > 0 ? [label.slice(0, cut), label.slice(cut + 1)] : ['', label]
}
const PCT_W = 6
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

export async function renderPane($: EngineInterface, e: RenderInput) {
  const { Box, Text } = $.ui.resolve(e)
  const v: TelemetryView = await read($, viewAtom)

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

  const row = (l: TreeLine) => {
    if (l.kind === 'gap') return <Text dimColor>{l.branch}</Text>
    const isAgent = l.kind === 'agent'
    const isDone = isAgent && l.depth > 0 && (l.status === 'done' || l.status === 'failed')
    // El icono va en su columna de ancho fijo: el texto empieza siempre en el mismo sitio.
    const [icon, name] = isAgent ? ['🤖', l.label] : splitIcon(l.label)
    // Un agente no es una parte del tiempo de su padre (corre en paralelo o en
    // segundo plano): sin porcentaje ni barra. Solo las categorías los llevan.
    const pct = isAgent ? '' : `${Math.round(l.share * 100)}%`
    return (
      <Box flexDirection="row">
        <Box flexShrink={0}>
          <Text dimColor>{l.branch}</Text>
        </Box>
        {isAgent ? (
          <Box width={STATUS_W} flexShrink={0}>
            <Text color={statusColor(l.status)}>{statusIcon(l).trim()}</Text>
          </Box>
        ) : null}
        <Box width={ICON_W} flexShrink={0}>
          <Text dimColor={isDone}>{icon}</Text>
        </Box>
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          <Text wrap="truncate-end">
            {isAgent ? (
              <Text bold dimColor={isDone} color={agentColor(l)}>{name}</Text>
            ) : (
              <Text>{name}</Text>
            )}
            {l.detail ? <Text dimColor>{`  ${l.detail}`}</Text> : null}
            {l.status === 'asking' ? <Text color={statusColor('asking')}>{`  Waiting for you ${clock(l.askingMs ?? 0)}`}</Text> : null}
            {l.status === 'queued' ? <Text color={statusColor('queued')}>{`  Queued (lock) ${clock(l.queuedMs ?? 0)}`}</Text> : null}
          </Text>
        </Box>
        {isAgent ? (
          // Un agente no lleva % ni barra: en ese hueco, a la derecha del tiempo, va su modelo.
          [
            cells(clock(l.ms), '', '', { bold: true, dim: isDone })[0],
            // Empieza donde el primer dígito de un porcentaje de dos cifras («46%»), alineado a la derecha en PCT_W.
            <Box width={PCT_W + BAR_W} flexShrink={0} paddingLeft={PCT_W - 3}>
              <Text color={l.model ? modelColor(l.model) : undefined} dimColor={isDone} wrap="truncate-end">{l.model ?? ''}</Text>
            </Box>,
          ]
        ) : (
          cells(clock(l.ms), pct, bar(l.share, BAR_W - 1), { dim: true, barColor: 'subtle' })
        )}
      </Box>
    )
  }

  return (
    <Box flexDirection="column" paddingTop={1}>
      {v.lines.length === 0 && <Text dimColor>No timings yet.</Text>}
      {v.lines.map(row)}
      <Text> </Text>
      <Text dimColor>
        <Text color={statusColor('running')}>●</Text> Working  <Text color={statusColor('waiting')}>●</Text> Waiting for a subagent{'  '}
        <Text color={statusColor('asking')}>●</Text> Waiting for you  <Text color={statusColor('queued')}>●</Text> Queued (lock){'  '}
        <Text color={statusColor('done')}>●</Text> Done{'  '}
        <Text color={statusColor('failed')}>●</Text> Failed
      </Text>
    </Box>
  )
}
