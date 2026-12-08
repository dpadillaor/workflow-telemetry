// Punto de entrada del mod: lee las opciones y registra sus tres partes.
// El orden importa en `tool.run`: lo registrado antes queda por fuera, así que la telemetría
// envuelve al semáforo y la espera en cola se ve como una pausa, no como tiempo de la herramienta.
// Las partes no se conocen entre sí: aquí se conecta el semáforo con la telemetría, y las dos
// leen el mismo fichero del proyecto (project-config.ts).

import type { Register } from 'claude-code'

import { registerApprovals } from './approvals/hooks'
import { readConfig } from './config'
import { registerLock } from './lock/hooks'
import { createProjectSource, currentProjectConfig } from './project-config'
import { categoryRules } from './telemetry/categories'
import { classifyBash } from './telemetry/classify'
import { createTelemetry, lockQueued, ownerLabel, registerTelemetry } from './telemetry/hooks'

export const register: Register = (on, options) => {
  const cfg = readConfig(options)
  const telemetry = createTelemetry()
  const project = createProjectSource()
  registerTelemetry(on, telemetry, cfg.openPane, project)
  registerLock(on, cfg.lock, {
    ownerOf: (agentId, command) => {
      const rules = categoryRules(currentProjectConfig(project).categories)
      return `${ownerLabel(telemetry, agentId)} · ${classifyBash(command, rules).sub}`
    },
    onQueue: (agentId, isStart) => lockQueued(telemetry, agentId, isStart),
  }, project)
  registerApprovals(on, cfg.approvals)
}
