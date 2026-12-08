// Instantánea de las estadísticas: lo que el panel dibuja. Se calcula al dibujar.

import type { TelemetryView } from '../../types'
import type { Stats } from './stats'
import { buildTree, flatten } from './tree'

export function buildView(s: Stats, now: number): TelemetryView {
  return { lines: flatten(buildTree(s, now)) }
}
