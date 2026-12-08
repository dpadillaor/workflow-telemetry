/** `waiting`: esperando a un subagente; `asking`: esperando a que contestes; `queued`: en la cola de un lock. */
export type Status = 'running' | 'done' | 'failed' | 'waiting' | 'asking' | 'queued'

/** Un nodo del árbol: un agente (con hijos) o una categoría de tiempo (hoja). */
export type TreeNode = {
  kind: 'agent' | 'cat'
  label: string
  /** En una categoría: los comandos o herramientas que más tiempo comieron. */
  detail: string
  ms: number
  status?: Status
  /** En un agente: modelo corto y esfuerzo («sonnet 5.5 · medium»). */
  model?: string
  /** Mientras te espera (status `asking`): cuánto lleva esperando. No cuenta en su tiempo. */
  askingMs?: number
  /** Mientras espera en la cola del semáforo (status `queued`): cuánto lleva. No cuenta en su tiempo. */
  queuedMs?: number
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
  status?: Status
  model?: string
  askingMs?: number
  queuedMs?: number
  /** Profundidad del agente: 0 main, 1 sus hijos… */
  depth: number
}

export type TelemetryView = {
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
