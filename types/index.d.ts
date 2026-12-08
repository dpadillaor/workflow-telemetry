/** `waiting`: esperando a un subagente; `asking`: esperando a que contestes; `queued`: en la cola de un lock. */
export type Status = 'running' | 'done' | 'failed' | 'waiting' | 'asking' | 'queued'

/** Un nodo del árbol: un agente (con hijos) o una categoría de tiempo (hoja). */
export type TreeNode = {
  kind: 'agent' | 'cat'
  /** En un agente: su id (`main` o el del subagente), con el que se pliega en el panel. */
  id?: string
  label: string
  /** En una categoría: los comandos o herramientas que más tiempo comieron. */
  detail: string
  ms: number
  status?: Status
  /** En un agente: familia, versión y esfuerzo abreviados («Son-5.5-Med»). */
  model?: string
  /** Mientras te espera (status `asking`): cuánto lleva esperando. No cuenta en su tiempo. */
  askingMs?: number
  /** Mientras espera en la cola del semáforo (status `queued`): cuánto lleva. No cuenta en su tiempo. */
  queuedMs?: number
  /** En un agente con datos: su contexto actual y su salida total, en tokens. */
  tokens?: Tokens
  children: TreeNode[]
}

/** Tokens de un agente: `context` el de su última petición, `output` la suma de todas. */
export type Tokens = { context?: number; output?: number }

/** Una línea del árbol ya aplanado, con sus ramas dibujadas. */
export type TreeLine = {
  branch: string
  /**
   * `gap`: línea vacía que separa las categorías de los subagentes.
   * `tokens`: bajo las categorías de un agente, su contexto y su salida (en `tokens`).
   */
  kind: 'agent' | 'cat' | 'gap' | 'tokens'
  /** En un agente: su id. */
  id?: string
  label: string
  detail: string
  ms: number
  /** Fracción del tiempo del padre. */
  share: number
  status?: Status
  model?: string
  askingMs?: number
  queuedMs?: number
  tokens?: Tokens
  /** Profundidad del agente: 0 main, 1 sus hijos… */
  depth: number
}

export type TelemetryView = {
  lines: TreeLine[]
}

declare module 'claude-code' {
  interface PluginState {
    /** Los agentes plegados en el panel (por id): hasta un /clear. */
    'workflow-telemetry': { collapsed: string[] }
  }
}
