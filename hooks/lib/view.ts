// Instantánea serializable de las estadísticas: lo que el panel dibuja.

import type { TelemetryView } from '../../types'
import { short } from './format'
import type { Stats } from './stats'
import { buildTree, flatten } from './tree'

export const EMPTY_VIEW: TelemetryView = {
  wallMs: 0, lines: [], approvals: 0, approvalDetail: '', queued: 0, queuedDetail: '', lockTimeouts: 0,
}

export function buildView(s: Stats, now: number): TelemetryView {
  return {
    wallMs: now - s.startedAt,
    lines: flatten(buildTree(s, now)),
    approvals: [...s.approvals.values()].reduce((a, n) => a + n, 0),
    approvalDetail: [...s.approvals].map(([k, n]) => `${k} ×${n}`).join(', '),
    queued: [...s.queued.values()].reduce((a, b) => a + b.calls, 0),
    queuedDetail: [...s.queued].map(([g, b]) => `${g} ×${b.calls}, ${short(b.ms)}`).join('; '),
    lockTimeouts: s.lockTimeouts,
  }
}
