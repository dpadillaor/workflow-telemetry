// Árbol de agentes: cada agente con sus categorías de tiempo y, colgando,
// los subagentes que lanzó. Puro: lo usa el panel.

import type { Status, TreeLine, TreeNode } from '../../types'
import { categoryDef, parseToolKey } from './categories'
import type { CategoryId } from './categories'
import { kindOf, modelTag, nameOf } from './names'
import { MAIN, lifeOf, phasesAt, toolsAt } from './stats'
import type { Bucket, LoopStats, Phase, Stats } from './stats'

/** Lo que en pantalla redondea a 0 % (menos de esto del agente) va a «More». */
const MIN_SHARE = 0.005

/**
 * Una hoja de una categoría. `listed`: sale en el detalle («Edit ×3»); las fases del modelo
 * (generar el contenido de un fichero o un script) suman a la línea pero no se nombran.
 */
type Leaf = { name: string; b: Bucket; listed: boolean }
type Cat = { id: CategoryId; ms: number; leaves: Leaf[] }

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
function categories(l: LoopStats, now: number): Cat[] {
  const cats = new Map<CategoryId, Cat>()
  const put = (id: CategoryId, leaf: Leaf) => {
    if (leaf.b.ms <= 0) return
    const c = cats.get(id) ?? { id, ms: 0, leaves: [] }
    c.ms += leaf.b.ms
    c.leaves.push(leaf)
    cats.set(id, c)
  }
  const phases = phasesAt(l, now)
  for (const p of Object.keys(PHASE_CATEGORY) as Phase[]) put(PHASE_CATEGORY[p], { name: p, b: phases[p], listed: false })
  for (const [key, b] of toolsAt(l, now)) {
    const { category, leaf } = parseToolKey(key)
    // Sin categoría: su tiempo es de un subagente, que ya lo cuenta.
    if (category) put(category, { name: leaf, b, listed: true })
  }
  return [...cats.values()].sort((a, b) => b.ms - a.ms)
}

/** «check.sh --fast ×4, check.sh (full) ×1»: los dos que más tiempo comieron. */
function topOf(c: Cat): string {
  if (categoryDef(c.id).hideDetail) return ''
  return c.leaves
    .filter(x => x.listed)
    .sort((a, b) => b.b.ms - a.b.ms)
    .slice(0, 2)
    .map(x => (x.b.calls ? `${x.name} ×${x.b.calls}` : x.name))
    .join(', ')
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

function agentNode(s: Stats, l: LoopStats, now: number, byParent: Children): TreeNode {
  const ms = lifeOf(l, now)
  const kids = byParent.get(l.id) ?? []
  const cats = categories(l, now)
  const shown = cats.filter(c => c.ms > 0 && c.ms >= ms * MIN_SHARE)
  const hidden = cats.filter(c => !shown.includes(c))
  const children: TreeNode[] = shown.map(c => ({ kind: 'cat', label: categoryDef(c.id).label, detail: topOf(c), ms: c.ms, children: [] }))
  const restMs = hidden.reduce((a, c) => a + c.ms, 0)
  if (restMs > 0) children.push({ kind: 'cat', label: `· More (${hidden.length})`, detail: hidden.map(c => categoryDef(c.id).label).join(', '), ms: restMs, children: [] })
  // Lo que no es ni el modelo ni una herramienta (el engine entre pasos, hooks…),
  // para que las líneas de un agente sumen su tiempo. La espera a subagentes no cuenta: su cronómetro se pausa.
  const counted = cats.reduce((a, c) => a + c.ms, 0)
  const overhead = ms - counted
  // Misma regla que las demás líneas: se ve si en pantalla sale al 1 % o más.
  if (overhead > 0 && overhead >= ms * MIN_SHARE) children.push({ kind: 'cat', label: '🔩 Overhead', detail: 'engine between steps', ms: overhead, children: [] })
  const subs = kids
    .map(k => agentNode(s, k, now, byParent))
    .sort((a, b) => isActive(a) === isActive(b) ? b.ms - a.ms : isActive(a) ? -1 : 1)
  const askingMs = l.askStartedAt !== undefined ? now - l.askStartedAt : undefined
  const queuedMs = l.queueStartedAt !== undefined ? now - l.queueStartedAt : undefined
  const tokens = l.contextTokens !== undefined || l.outputTokens !== undefined ? { context: l.contextTokens, output: l.outputTokens } : undefined
  return { kind: 'agent', id: l.id, label: nameOf(l, s.title), detail: kindOf(l), ms, status: statusOf(l), model: modelTag(l), askingMs, queuedMs, tokens, children: [...children, ...subs] }
}

export function buildTree(s: Stats, now: number): TreeNode {
  return agentNode(s, s.loops.get(MAIN) ?? [...s.loops.values()][0]!, now, childrenIndex(s))
}

function lineOf(node: TreeNode, branch: string, parentMs: number, depth: number): TreeLine {
  return {
    branch,
    kind: node.kind,
    id: node.id,
    label: node.label,
    detail: node.detail,
    ms: node.ms,
    share: parentMs > 0 ? Math.min(1, node.ms / parentMs) : 0,
    status: node.status,
    model: node.model,
    askingMs: node.askingMs,
    queuedMs: node.queuedMs,
    tokens: node.tokens,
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
  for (const c of cats) out.push(lineOf(c, inner + rail, node.ms, depth))
  if (node.tokens) out.push({ ...lineOf(node, inner + rail, node.ms, depth), kind: 'tokens', id: undefined, label: '', detail: '', ms: 0, share: 0, status: undefined })
  subs.forEach((sub, i) => {
    const isLast = i === subs.length - 1
    out.push({ ...GAP, branch: `${inner}│` })
    out.push(...flatten(sub, `${inner}${isLast ? '└─▶ ' : '├─▶ '}`, `${inner}${isLast ? '    ' : '│   '}`, depth + 1, node.ms))
  })
  return out
}

const GAP: TreeLine = { branch: '', kind: 'gap', label: '', detail: '', ms: 0, share: 0, depth: 0 }
