// Instantánea serializable de las estadísticas: lo que el panel dibuja.

import type { TelemetryView } from '../../types'
import type { Stats } from './stats'
import { buildTree, flatten } from './tree'

export const EMPTY_VIEW: TelemetryView = { lines: [] }

export function buildView(s: Stats, now: number): TelemetryView {
  return { lines: flatten(buildTree(s, now)) }
}
