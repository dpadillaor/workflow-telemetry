// Árbol de agentes: cada agente con sus categorías de tiempo y, colgando,
// los subagentes que lanzó. Puro: lo usa el panel.

import type { Group, GroupsView, Part, Status, TreeLine, TreeNode } from '../../types'
import { categoryDef, parseToolKey } from './categories'
import type { CategoryId } from './categories'
import { modelTag, nameOf } from './names'
import { MAIN, generationAt, lifeOf, phasesAt, toolsAt } from './stats'
import type { Bucket, LoopStats, Phase, Stats } from './stats'

/** Por debajo de esto, el Overhead de un agente es redondeo de las sumas y no se enseña. */
const MIN_OVERHEAD_MS = 1

/**
 * Una hoja de una categoría. `listed`: sale en el detalle («Edit ×3»); las fases del modelo
 * (generar el contenido de un fichero o un script) suman a la línea pero no se nombran.
 */
type Leaf = { name: string; b: Bucket; listed: boolean }
export type Cat = { id: CategoryId; ms: number; leaves: Leaf[] }

/** Cómo se llama cada fase del modelo en el desglose de su categoría. */
const PHASE_LABEL: Record<Phase, string> = {
  waiting: 'Waiting for API',
  thinking: 'Reasoning',
  writing: 'Text',
  toolArgs: 'Tool args',
  // Solo lo que no llegó a ejecutarse (denegado, cancelado) o un Bash a medias: lo demás va a su herramienta.
  fileWrite: 'Generating content',
  pythonWrite: 'Generating script',
}

/** Dónde suma cada fase del modelo: todo lo que tarda Claude en sus servidores es Thinking, salvo escribir ficheros o scripts. */
const PHASE_CATEGORY: Record<Phase, CategoryId> = {
  waiting: 'thinking',
  thinking: 'thinking',
  writing: 'thinking',
  toolArgs: 'thinking',
  // Escribir ficheros: generar el contenido de un Edit/Write (más guardarlo, con las herramientas).
  fileWrite: 'writing',
  // Python: generar el script (más ejecutarlo, con las herramientas Bash).
  pythonWrite: 'python',
}

/** Las categorías del agente a la hora `now`: lo apuntado más lo que va en curso (la fase abierta, las herramientas en vuelo). */
export function categories(l: LoopStats, now: number): Cat[] {
  const cats = new Map<CategoryId, Cat>()
  const put = (id: CategoryId, leaf: Leaf) => {
    if (leaf.b.ms <= 0) return
    const c = cats.get(id) ?? { id, ms: 0, leaves: [] }
    c.ms += leaf.b.ms
    c.leaves.push(leaf)
    cats.set(id, c)
  }
  const { phases, tools } = withGeneration(l, now)
  for (const p of Object.keys(PHASE_CATEGORY) as Phase[]) put(PHASE_CATEGORY[p], { name: PHASE_LABEL[p], b: phases[p], listed: false })
  for (const [key, b] of tools) {
    const { category, leaf } = parseToolKey(key)
    // Sin categoría: su tiempo es de un subagente, que ya lo cuenta.
    if (category) put(category, { name: leaf, b, listed: true })
  }
  return [...cats.values()].sort((a, b) => b.ms - a.ms)
}

/** Si la línea de esta herramienta se lleva la generación de sus argumentos: solo si suma en la misma categoría que `fileWrite`. */
export function takesGeneration(key: string): boolean {
  return parseToolKey(key).category === PHASE_CATEGORY.fileWrite
}

/**
 * Fases y herramientas a la hora `now`, con la generación que ya se sabe de qué llamada es en la línea
 * de su herramienta y no en «Generating content». Solo dentro de la misma categoría (📝 Writing): los
 * totales por categoría y del agente no cambian. Copias: los contadores no se tocan.
 */
function withGeneration(l: LoopStats, now: number): { phases: Record<Phase, Bucket>; tools: ReadonlyMap<string, Bucket> } {
  const phases = phasesAt(l, now)
  const tools = toolsAt(l, now)
  const moved = generationAt(l, now).filter(g => takesGeneration(g.key))
  if (moved.length === 0) return { phases, tools }
  const outTools = new Map([...tools].map(([k, b]) => [k, { ...b }]))
  const write = { ...phases.fileWrite }
  for (const g of moved) {
    const ms = Math.min(g.ms, write.ms)
    write.ms -= ms
    const b = outTools.get(g.key)
    if (b) b.ms += ms
    else outTools.set(g.key, { ms, calls: 0 })
  }
  return { phases: { ...phases, fileWrite: write }, tools: outTools }
}

/**
 * El número de la columna `×N` de una categoría: sus llamadas a herramientas. Thinking no lleva
 * (qué cuenta ahí está por decidir): este es el único sitio donde enchufarlo.
 */
export type Count = { calls?: number; reasoned?: number }

/**
 * El número de la columna `×N`: en Thinking, las peticiones al modelo y cuántas trajeron
 * razonamiento (`×42/25`); en las demás, sus llamadas a herramientas.
 */
/** Las peticiones al modelo y cuántas razonaron: las de un agente o la suma de todos. */
export type Requests = { requests: number; reasoned: number }

export function countOf(c: Cat, l: Requests): Count {
  if (c.id === 'thinking') return l.requests > 0 ? { calls: l.requests, reasoned: l.reasoned } : {}
  return { calls: c.leaves.reduce((n, x) => n + (x.listed ? x.b.calls : 0), 0) }
}

/**
 * Lo que tarda de media cada petición: el tiempo de Thinking (esperar a la API, razonar, escribir
 * texto y argumentos: todo lo que tarda el modelo) entre las peticiones. El tiempo del agente no:
 * incluye herramientas, que no son de la petición.
 */
export function averageOf(c: Cat, l: Requests): number | undefined {
  return c.id === 'thinking' && l.requests > 0 ? c.ms / l.requests : undefined
}

/** El desglose de una categoría, de más a menos tiempo: herramientas con sus llamadas, fases sin ellas. */
export function partsOf(c: Cat): Part[] {
  return [...c.leaves]
    .sort((a, b) => b.b.ms - a.b.ms)
    .map(x => (x.listed ? { name: x.name, ms: x.b.ms, calls: x.b.calls, maxMs: x.b.maxMs, wallMs: x.b.wallMs } : { name: x.name, ms: x.b.ms }))
}

/** Sigue vivo: trabajando o en pausa (esperando a un subagente, a ti o a un lock); va arriba. */
const ACTIVE = new Set<Status | undefined>(['running', 'waiting', 'asking', 'queued'])
const isActive = (n: TreeNode) => ACTIVE.has(n.status)

function statusOf(l: LoopStats): Status {
  if (l.askStartedAt !== undefined) return 'asking'
  if (l.queueStartedAt !== undefined) return 'queued'
  if (l.waitStartedAt !== undefined) return 'waiting'
  if (l.id === MAIN) return l.turnStartedAt !== undefined ? 'running' : 'done'
  return l.status
}

/** Los hijos de cada agente, por id del padre: se calcula una vez por árbol. */
type Children = ReadonlyMap<string, readonly LoopStats[]>

function childrenIndex(s: Stats): Children {
  const byParent = new Map<string, LoopStats[]>()
  for (const k of s.loops.values()) {
    if (k.id === MAIN) continue
    const p = k.parentId ?? MAIN
    const list = byParent.get(p)
    if (list) list.push(k)
    else byParent.set(p, [k])
  }
  return byParent
}

/**
 * Las líneas de categoría de un tiempo `ms`: todas, cada una en su línea aunque salga con 0 % (sin
 * regla de `More`: si no caben, el panel hace scroll), y `Overhead` con lo que no es ni el modelo ni
 * una herramienta, para que sumen `ms`.
 */
function categoryNodes(cats: Cat[], ms: number, req: Requests): TreeNode[] {
  const children: TreeNode[] = cats.filter(c => c.ms > 0).map(c => ({
    kind: 'cat', category: c.id, label: categoryDef(c.id).label, ms: c.ms, ...countOf(c, req), avgMs: averageOf(c, req), parts: partsOf(c), children: [],
  }))
  // Lo que no es ni el modelo ni una herramienta (el engine entre pasos, hooks…),
  // para que las líneas de un agente sumen su tiempo. La espera a subagentes no cuenta: su cronómetro se pausa.
  const counted = cats.reduce((a, c) => a + c.ms, 0)
  const overhead = ms - counted
  // Menos de un milisegundo es el redondeo de las sumas, no tiempo del engine.
  if (overhead >= MIN_OVERHEAD_MS) children.push({ kind: 'cat', label: '🔩 Overhead', ms: overhead, children: [] })
  return children
}

function agentNode(s: Stats, l: LoopStats, now: number, byParent: Children): TreeNode {
  const ms = lifeOf(l, now)
  const kids = byParent.get(l.id) ?? []
  const children = categoryNodes(categories(l, now), ms, l)
  const subs = kids
    .map(k => agentNode(s, k, now, byParent))
    .sort((a, b) => isActive(a) === isActive(b) ? b.ms - a.ms : isActive(a) ? -1 : 1)
  const askingMs = l.askStartedAt !== undefined ? now - l.askStartedAt : undefined
  const queuedMs = l.queueStartedAt !== undefined ? now - l.queueStartedAt : undefined
  const tokens = l.contextTokens !== undefined || l.outputTokens !== undefined ? { context: l.contextTokens, output: l.outputTokens } : undefined
  return { kind: 'agent', id: l.id, label: nameOf(l, s.title), ms, status: statusOf(l), model: modelTag(l), askingMs, queuedMs, tokens, children: [...children, ...subs] }
}

export function buildTree(s: Stats, now: number): TreeNode {
  return agentNode(s, s.loops.get(MAIN) ?? [...s.loops.values()][0]!, now, childrenIndex(s))
}

function lineOf(node: TreeNode, branch: string, parentMs: number, depth: number, owner?: string): TreeLine {
  return {
    branch,
    kind: node.kind,
    id: node.id,
    label: node.label,
    ms: node.ms,
    share: parentMs > 0 ? Math.min(1, node.ms / parentMs) : 0,
    status: node.status,
    model: node.model,
    askingMs: node.askingMs,
    queuedMs: node.queuedMs,
    tokens: node.tokens,
    category: node.category,
    calls: node.calls,
    reasoned: node.reasoned,
    avgMs: node.avgMs,
    parts: node.parts,
    owner,
    depth,
  }
}

/**
 * Aplana un agente: su línea, sus categorías sangradas sin rama propia, sus tokens (si los hay) y,
 * tras un hueco, sus subagentes colgando con `├─▶` / `└─▶`.
 * `inner` es el sangrado de todo lo que está dentro de este agente.
 */
export function flatten(node: TreeNode, branch = '', inner = '', depth = 0, parentMs = node.ms): TreeLine[] {
  const cats = node.children.filter(c => c.kind === 'cat')
  const subs = node.children.filter(c => c.kind === 'agent')
  const rail = subs.length > 0 ? '│   ' : '    '
  const out = [lineOf(node, branch, parentMs, depth)]
  cats.forEach((c, i) => out.push({ ...lineOf(c, inner + rail, node.ms, depth, node.id), ...(i === 0 ? { first: true } : {}) }))
  if (node.tokens) out.push({ ...lineOf(node, inner + rail, node.ms, depth), kind: 'tokens', id: undefined, label: '', ms: 0, share: 0, status: undefined })
  subs.forEach((sub, i) => {
    const isLast = i === subs.length - 1
    out.push({ ...GAP, branch: `${inner}│` })
    out.push(...flatten(sub, `${inner}${isLast ? '└─▶ ' : '├─▶ '}`, `${inner}${isLast ? '    ' : '│   '}`, depth + 1, node.ms))
  })
  return out
}

const GAP: TreeLine = { branch: '', kind: 'gap', label: '', ms: 0, share: 0, depth: 0 }

/**
 * La pestaña Groups: cada categoría sumada de todos los agentes, con todas sus partes (la misma parte
 * de varios agentes, una sola: tiempo y llamadas sumados, la más lenta de todas), sobre el tiempo de
 * la sesión (la suma de los agentes, sin pausas; con `Overhead`, suman el 100 %). Sin regla de `More`.
 * Con `agentId`, solo ese agente: sus partes, su tiempo y su salida. Se calcula al dibujar, sin guardar nada.
 */
export function buildGroupsView(s: Stats, now: number, agentId?: string): GroupsView {
  const merged = new Map<CategoryId, Cat>()
  const req: Requests = { requests: 0, reasoned: 0 }
  let total = 0
  let output: number | undefined
  const only = agentId === undefined ? undefined : s.loops.get(agentId)
  for (const l of only ? [only] : s.loops.values()) {
    total += lifeOf(l, now)
    req.requests += l.requests
    req.reasoned += l.reasoned
    if (l.outputTokens !== undefined) output = (output ?? 0) + l.outputTokens
    for (const c of categories(l, now)) {
      const m = merged.get(c.id)
      if (m) {
        m.ms += c.ms
        m.leaves.push(...c.leaves)
      } else merged.set(c.id, { id: c.id, ms: c.ms, leaves: [...c.leaves] })
    }
  }
  const share = (ms: number) => (total > 0 ? Math.min(1, ms / total) : 0)
  const groups: Group[] = [...merged.values()].map(c => ({
    label: categoryDef(c.id).label, ms: c.ms, share: share(c.ms), ...countOf(c, req), avgMs: averageOf(c, req), parts: mergeParts(partsOf(c)),
  }))
  const overhead = total - [...merged.values()].reduce((a, c) => a + c.ms, 0)
  if (overhead > 0) groups.push({ label: '🔩 Overhead', ms: overhead, share: share(overhead), parts: [] })
  return { groups: groups.filter(g => g.ms > 0).sort((a, b) => b.ms - a.ms), output, agentId: only?.id }
}

/** La misma parte de varios agentes, una sola: tiempo, llamadas y tiempo de pared sumados, y la más lenta. */
function mergeParts(parts: readonly Part[]): Part[] {
  const byName = new Map<string, Part>()
  for (const p of parts) {
    const m = byName.get(p.name)
    if (!m) byName.set(p.name, { ...p })
    else {
      m.ms += p.ms
      if (p.calls !== undefined) m.calls = (m.calls ?? 0) + p.calls
      if (p.maxMs !== undefined) m.maxMs = Math.max(m.maxMs ?? 0, p.maxMs)
      if (p.wallMs !== undefined) m.wallMs = (m.wallMs ?? 0) + p.wallMs
    }
  }
  return [...byName.values()].sort((a, b) => b.ms - a.ms)
}
