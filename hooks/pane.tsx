// El panel lateral: el árbol de agentes, leído de la instantánea del atom.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { TelemetryView, TreeLine } from '../types'
import { bar, clock, short, statusIcon } from './lib/format'
import { EMPTY_VIEW } from './lib/view'

export const PANE_ID = 'timings'
export const PANE_TITLE = 'Timings'

// Cambia la etiqueta si cambia la forma de TelemetryView.
const viewAtom = atom({ plugin: 'workflow-telemetry', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-5' })

export async function publishView($: EngineInterface, view: TelemetryView): Promise<void> {
  await update($, viewAtom, () => view)
}

const TIME_W = 8
const PCT_W = 6
const BAR_W = 9

const MODEL_COLOR: [RegExp, string][] = [
  [/^opus/, 'planMode'],
  [/^sonnet/, 'suggestion'],
  [/^haiku/, 'success'],
  [/^fable/, 'warning'],
]

function modelColor(model: string): string | undefined {
  return MODEL_COLOR.find(([re]) => re.test(model))?.[1]
}

function agentColor(l: TreeLine): string | undefined {
  if (l.depth === 0) return 'claude'
  if (l.status === 'running') return 'claude'
  if (l.status === 'failed') return 'error'
  return undefined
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
    const isDone = isAgent && l.depth > 0 && l.status !== 'running'
    // La raíz no es parte de nada: sin porcentaje ni barra.
    const isRoot = isAgent && l.depth === 0
    const pct = isRoot ? '' : `${Math.round(l.share * 100)}%`
    return (
      <Box flexDirection="row">
        <Box flexGrow={1} flexShrink={1} overflow="hidden">
          <Text wrap="truncate-end">
            <Text dimColor>{l.branch}</Text>
            {isAgent ? (
              <Text bold dimColor={isDone} color={agentColor(l)}>{`${statusIcon(l)}🤖 ${l.label}`}</Text>
            ) : (
              <Text>{l.label}</Text>
            )}
            {!isAgent && l.detail ? <Text dimColor>{`  ${l.detail}`}</Text> : null}
          </Text>
        </Box>
        {isAgent && l.model ? (
          <Box flexShrink={0} paddingLeft={1}>
            <Text color={modelColor(l.model)} dimColor={isDone}>{l.model}</Text>
          </Box>
        ) : null}
        {cells(clock(l.ms), pct, isRoot ? '' : bar(l.share, BAR_W - 1), { bold: isAgent, dim: isDone || !isAgent, barColor: isAgent ? 'claude' : 'subtle' })}
      </Box>
    )
  }

  return (
    <Box flexDirection="column">
      <Box flexDirection="row">
        <Box flexGrow={1}>
          <Text>
            <Text bold>⏱ {short(v.activeMs)} active</Text>
            <Text dimColor> · {short(v.wallMs)} wall</Text>
          </Text>
        </Box>
        {cells('time', '%', '', { dim: true })}
      </Box>
      <Text> </Text>
      {v.lines.length === 0 && <Text dimColor>No timings yet.</Text>}
      {v.lines.map(row)}
      <Text> </Text>
      <Text dimColor>● running  ✓ done  · /timings reset</Text>
    </Box>
  )
}
