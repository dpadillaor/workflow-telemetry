// Punto de entrada del mod: lee las opciones y registra sus tres partes.
// El orden importa en `tool.run`: lo registrado antes queda por fuera, así que la telemetría
// envuelve al semáforo y la espera en cola se ve como una pausa, no como tiempo de la herramienta.

import type { Register } from 'claude-code'

import { registerApprovals } from './approvals/hooks'
import { readConfig } from './config'
import { registerLock } from './lock/hooks'
import { createTelemetry, registerTelemetry } from './telemetry/hooks'

export const register: Register = (on, options) => {
  const cfg = readConfig(options)
  const telemetry = createTelemetry()
  registerTelemetry(on, telemetry, cfg.openPane)
  registerLock(on, cfg.lock, telemetry)
  registerApprovals(on, cfg.approvals)
}
