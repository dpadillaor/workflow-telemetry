/** `waiting`: esperando a un subagente; `asking`: esperando a que contestes; `queued`: en la cola de un lock. */
export type Status = 'running' | 'done' | 'failed' | 'waiting' | 'asking' | 'queued'

/** Un nodo del árbol: un agente (con hijos) o una categoría de tiempo (hoja). */
export type TreeNode = {
  kind: 'agent' | 'cat'
  /** En un agente: su id (`main` o el del subagente), con el que se pliega en el panel. */
  id?: string
  label: string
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
  /** En una categoría de verdad (no «More» ni «Overhead»): su id, con el que se despliega. */
  category?: string
  /** En una categoría: sus llamadas a herramientas (la columna `×N`); ausente si no se cuentan (Thinking). */
  calls?: number
  /** En Thinking: de esas peticiones, las que trajeron razonamiento (`×42/25`). */
  reasoned?: number
  /** En Thinking: tiempo medio por petición. */
  avgMs?: number
  /** En una categoría: su desglose, de más a menos tiempo (lo que se ve al desplegarla). */
  parts?: Part[]
  children: TreeNode[]
}

/**
 * Una parte de una categoría: una herramienta o comando (`pnpm vitest`, `Read`) o una fase del modelo.
 * `wallMs`: lo que tardaron sus llamadas sumado (sin repartir entre las paralelas); la media sale de ahí.
 */
export type Part = { name: string; ms: number; calls?: number; maxMs?: number; wallMs?: number }

/** Un grupo de la pestaña Groups: una categoría sumada de todos los agentes, con todas sus partes. */
export type Group = {
  /** Emoji y nombre, como en el árbol. */
  label: string
  ms: number
  /** Fracción del tiempo de la sesión (la suma de los agentes, sin pausas). */
  share: number
  calls?: number
  /** En Thinking: cuántas peticiones razonaron, y el tiempo medio por petición. */
  reasoned?: number
  avgMs?: number
  parts: Part[]
}

/** Un agente del selector: su id y su nombre. */
export type AgentRef = { id: string; label: string }

/**
 * El filtro por agente de Calls, Slowest y Groups: los que se pueden elegir, en orden de creación
 * (main primero), y el elegido (ausente: todos).
 */
export type AgentFilter = { agents: AgentRef[]; agentId?: string }

/** La pestaña Groups: sus grupos, de más a menos tiempo, y la salida en tokens. `agentId`: el agente que se ve (ausente: todos). */
export type GroupsView = { groups: Group[]; output?: number; agentId?: string }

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
  ms: number
  /** Fracción del tiempo del padre. */
  share: number
  status?: Status
  model?: string
  askingMs?: number
  queuedMs?: number
  tokens?: Tokens
  category?: string
  calls?: number
  reasoned?: number
  avgMs?: number
  parts?: Part[]
  /** En una categoría: el id del agente al que pertenece. */
  owner?: string
  /** En una categoría: si es la primera de su agente (en ella va el `−` que pliega todas las suyas). */
  first?: boolean
  /** Profundidad del agente: 0 main, 1 sus hijos… */
  depth: number
}

export type TelemetryView = {
  lines: TreeLine[]
}

/** Una llamada tal como sale en Calls o Slowest. */
export type CallRow = {
  /** Inicio, en hora de reloj. */
  at: number
  /** El nombre del agente que la hizo y su modelo abreviado (para el color). */
  agent: string
  model?: string
  /** El emoji de su categoría. */
  icon: string
  label: string
  ms: number
}

/** La pestaña del panel. */
export type PanelView = 'tree' | 'calls' | 'slowest' | 'groups'

declare module 'claude-code' {
  interface PluginState {
    /**
     * `collapsed`: los agentes plegados (por id). `expanded`: las categorías desplegadas
     * (`<agente>|<categoría>`). `view`: la pestaña. `agentFilter`: el agente de Calls, Slowest y Groups (`''`: todos).
     * Todo hasta un /clear.
     */
    'workflow-telemetry': { collapsed: string[]; expanded: string[]; view: PanelView; agentFilter: string }
  }
}
