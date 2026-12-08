// El panel lateral: el árbol de agentes, leído de la instantánea del atom.

import { atom, read, update } from 'claude-code'
import type { EngineInterface, RenderInput } from 'claude-code'

import type { TelemetryView, TreeLine } from '../types'
import { bar, clock, fit, short, statusIcon } from './lib/format'
import { EMPTY_VIEW } from './lib/view'

export const PANE_ID = 'tiempos'
export const PANE_TITLE = 'Tiempos'

// Cambia la etiqueta si cambia la forma de TelemetryView.
const viewAtom = atom({ plugin: 'workflow-telemetry', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-3' })

export async function publishView($: EngineInterface, view: TelemetryView): Promise<void> {
  await update($, viewAtom, () => view)
}

const TIME_W = 8
const BAR_W = 8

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
  const cols = Math.max(36, (e.props as { bodyColumns?: number }).bodyColumns ?? 60)
  const nameW = cols - TIME_W - BAR_W - 2

  const row = (l: TreeLine) => {
    const isAgent = l.kind === 'agent'
    const isDone = isAgent && l.depth > 0 && l.status !== 'running'
    const head = `${statusIcon(l)}${l.label}`
    const model = l.model ? `  ${l.model}` : ''
    const tail = l.detail ? `  ${l.detail}` : ''
    const room = Math.max(8, nameW - [...l.branch].length)
    // El modelo no se recorta: se recorta antes el nombre del agente.
    const headRoom = Math.max(4, room - [...model].length - [...tail].length)
    const headPart = [...head].length > headRoom ? fit(head, headRoom) : head
    const tailPart = fit(tail, Math.max(0, room - [...headPart].length - [...model].length))
    return (
      <Text wrap="truncate-end">
        <Text dimColor>{l.branch}</Text>
        <Text bold={isAgent} dimColor={isDone} color={isAgent ? agentColor(l) : undefined}>{headPart}</Text>
        {model && <Text color={modelColor(l.model ?? '')} dimColor={isDone}>{model}</Text>}
        <Text dimColor>{tailPart}</Text>
        <Text bold={isAgent} dimColor={isDone}>{clock(l.ms).padStart(TIME_W)}</Text>
        <Text> </Text>
        <Text color={isAgent ? 'claude' : 'subtle'} dimColor={isDone}>{bar(l.share, BAR_W)}</Text>
      </Text>
    )
  }

  return (
    <Box flexDirection="column">
      <Text>
        <Text bold>⏱ {short(v.wallMs)}</Text>
        <Text dimColor>  de reloj · tiempo · % del padre</Text>
      </Text>
      <Text> </Text>
      {v.lines.length === 0 && <Text dimColor>Aún no hay tiempos.</Text>}
      {v.lines.map(row)}
      <Text> </Text>
      <Text dimColor>{'─'.repeat(Math.min(cols, 48))}</Text>
      <Text wrap="truncate-end">
        <Text color="success">✔ {v.approvals}</Text> permisos auto-aprobados <Text dimColor>{v.approvalDetail}</Text>
      </Text>
      <Text wrap="truncate-end">
        <Text color="warning">🔒 {v.queued}</Text> colisiones encoladas <Text dimColor>{v.queuedDetail}</Text>
      </Text>
      {v.lockTimeouts > 0 && <Text color="error">⚠ {v.lockTimeouts} esperas agotaron el timeout</Text>}
      <Text dimColor>● corriendo  ✓ terminado  · /tiempos reset</Text>
    </Box>
  )
}
