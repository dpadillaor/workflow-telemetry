/** Un nodo del árbol: un agente (con hijos) o una categoría de tiempo (hoja). */
export type TreeNode = {
  kind: 'agent' | 'cat'
  label: string
  /** En una categoría: los comandos o herramientas que más tiempo comieron. */
  detail: string
  ms: number
  status?: 'running' | 'done' | 'failed'
  /** En un agente: modelo corto y esfuerzo («sonnet 5.5 · medium»). */
  model?: string
  children: TreeNode[]
}

/** Una línea del árbol ya aplanado, con sus ramas dibujadas. */
export type TreeLine = {
  branch: string
  /** `gap`: línea vacía que separa las categorías de los subagentes. */
  kind: 'agent' | 'cat' | 'gap'
  label: string
  detail: string
  ms: number
  /** Fracción del tiempo del padre. */
  share: number
  status?: 'running' | 'done' | 'failed'
  model?: string
  /** Profundidad del agente: 0 main, 1 sus hijos… */
  depth: number
}

export type TelemetryView = {
  wallMs: number
  /** Tiempo en que main estaba trabajando (sus turnos). */
  activeMs: number
  lines: TreeLine[]
  approvals: number
  approvalDetail: string
  queued: number
  queuedDetail: string
  lockTimeouts: number
}

declare module 'claude-code' {
  interface PluginState {
    'workflow-telemetry': { view: Shaped<TelemetryView> }
  }
}
