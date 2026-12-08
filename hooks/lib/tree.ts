// Árbol de agentes: cada agente con sus categorías de tiempo y, colgando,
// los subagentes que lanzó. Puro: lo usa el panel.

import type { Status, TreeLine, TreeNode } from '../../types'
import { CATEGORY_LABEL } from './classify'
import type { Category } from './classify'
import { MAIN, WRITE_TOOLS, kindOf, lifeOf, modelTag, nameOf } from './stats'
import type { Bucket, LoopStats, Stats } from './stats'

/** Herramientas que no son Bash, agrupadas por para qué sirven. */
const TOOL_GROUPS: [string, (t: string) => boolean][] = [
  [CATEGORY_LABEL.read, t => ['Read', 'Grep', 'Glob', 'LS', 'NotebookRead'].includes(t)],
  ['📝 Writing', t => WRITE_TOOLS.has(t)],
  ['🌐 Web', t => ['WebFetch', 'WebSearch'].includes(t) || t === 'web-fetch'],
  ['🧩 Skills/MCP', t => t === 'Skill' || t.startsWith('mcp__')],
]
/** Su tiempo ya está en el subagente hijo: no se cuenta dos veces. */
const SUBAGENT_TOOLS = new Set(['Agent', 'Task'])

type Cat = { label: string; ms: number; leaves: { name: string; b: Bucket }[] }

function groupOf(key: string): string | undefined {
  if (key.startsWith('bash:')) return CATEGORY_LABEL[key.split(':')[1] as Category] ?? '🔧 Other'
  if (SUBAGENT_TOOLS.has(key)) return undefined
  return TOOL_GROUPS.find(([, test]) => test(key))?.[0] ?? '🔧 Other tools'
}

function leafName(key: string): string {
  return key.startsWith('bash:') ? key.split(':').slice(2).join(':') : key
}

function categories(l: LoopStats): Cat[] {
  const cats = new Map<string, Cat>()
  const put = (label: string, name: string, b: Bucket) => {
    if (b.ms <= 0) return
    const c = cats.get(label) ?? { label, ms: 0, leaves: [] }
    c.ms += b.ms
    c.leaves.push({ name, b })
    cats.set(label, c)
  }
  // Todo lo que tarda Claude en sus servidores (leer, pensar, escribir) es una sola línea.
  for (const p of ['waiting', 'thinking', 'writing', 'toolArgs'] as const) put('🧠 Thinking', p, l.phases[p])
  // Escribir ficheros: generar el contenido de un Edit/Write (más guardarlo, abajo con las herramientas).
  put('📝 Writing', 'content', l.phases.fileWrite)
  // Python: generar el script (más ejecutarlo, abajo con las herramientas Bash).
  put(CATEGORY_LABEL.python, 'script', l.phases.pythonWrite)
  for (const [key, b] of l.tools) {
    const g = groupOf(key)
    if (g) put(g, leafName(key), b)
  }
  return [...cats.values()].sort((a, b) => b.ms - a.ms)
}

/** «check.sh --fast ×4, check.sh (completo) ×1»: los dos que más tiempo comieron. */
function topOf(c: Cat): string {
  if (c.label.startsWith('🧠') || c.label.startsWith('⏳')) return ''
  return c.leaves
    .filter(x => x.name !== 'content' && x.name !== 'script')
    .sort((a, b) => b.b.ms - a.b.ms)
    .slice(0, 2)
    .map(x => (x.b.calls ? `${x.name} ×${x.b.calls}` : x.name))
    .join(', ')
}

/** Se ve todo lo que en pantalla sale al 1 % o más; lo que redondea a 0 % va a «more». */
const MIN_SHARE = 0.005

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



function agentNode(s: Stats, l: LoopStats, now: number): TreeNode {
  const ms = lifeOf(l, now)
  const kids = [...s.loops.values()].filter(k => k.id !== MAIN && (k.parentId ?? MAIN) === l.id)
  const cats = categories(l)
  const shown = cats.filter(c => c.ms > 0 && c.ms >= ms * MIN_SHARE)
  const hidden = cats.filter(c => !shown.includes(c))
  const children: TreeNode[] = shown.map(c => ({ kind: 'cat', label: c.label, detail: topOf(c), ms: c.ms, children: [] }))
  const restMs = hidden.reduce((a, c) => a + c.ms, 0)
  if (restMs > 0) children.push({ kind: 'cat', label: `· More (${hidden.length})`, detail: hidden.map(c => c.label).join(', '), ms: restMs, children: [] })
  // Lo que no es ni el modelo ni una herramienta (el engine entre pasos, hooks…),
  // para que las líneas de un agente sumen su tiempo. La espera a subagentes no cuenta: su cronómetro se pausa.
  const counted = cats.reduce((a, c) => a + c.ms, 0)
  const overhead = ms - counted
  // Misma regla que las demás líneas: se ve si en pantalla sale al 1 % o más.
  if (overhead > 0 && overhead >= ms * MIN_SHARE) children.push({ kind: 'cat', label: '🔩 Overhead', detail: 'engine between steps', ms: overhead, children: [] })
  const subs = kids
    .map(k => agentNode(s, k, now))
    .sort((a, b) => isActive(a) === isActive(b) ? b.ms - a.ms : isActive(a) ? -1 : 1)
  const askingMs = l.askStartedAt !== undefined ? now - l.askStartedAt : undefined
  const queuedMs = l.queueStartedAt !== undefined ? now - l.queueStartedAt : undefined
  return { kind: 'agent', label: nameOf(l, s.title), detail: kindOf(l), ms, status: statusOf(l), model: modelTag(l), askingMs, queuedMs, children: [...children, ...subs] }
}

export function buildTree(s: Stats, now: number): TreeNode {
  return agentNode(s, s.loops.get(MAIN) ?? [...s.loops.values()][0]!, now)
}

function lineOf(node: TreeNode, branch: string, parentMs: number, depth: number): TreeLine {
  return {
    branch,
    kind: node.kind,
    label: node.label,
    detail: node.detail,
    ms: node.ms,
    share: parentMs > 0 ? Math.min(1, node.ms / parentMs) : 0,
    status: node.status,
    model: node.model,
    askingMs: node.askingMs,
    queuedMs: node.queuedMs,
    depth,
  }
}

/**
 * Aplana un agente: su línea, sus categorías sangradas sin rama propia y,
 * tras un hueco, sus subagentes colgando con `├─▶` / `└─▶`.
 * `inner` es el sangrado de todo lo que está dentro de este agente.
 */
export function flatten(node: TreeNode, branch = '', inner = '', depth = 0, parentMs = node.ms): TreeLine[] {
  const cats = node.children.filter(c => c.kind === 'cat')
  const subs = node.children.filter(c => c.kind === 'agent')
  const rail = subs.length > 0 ? '│   ' : '    '
  const out = [lineOf(node, branch, parentMs, depth)]
  for (const c of cats) out.push(lineOf(c, inner + rail, node.ms, depth))
  subs.forEach((sub, i) => {
    const isLast = i === subs.length - 1
    out.push({ ...GAP, branch: `${inner}│` })
    out.push(...flatten(sub, `${inner}${isLast ? '└─▶ ' : '├─▶ '}`, `${inner}${isLast ? '    ' : '│   '}`, depth + 1, node.ms))
  })
  return out
}

const GAP: TreeLine = { branch: '', kind: 'gap', label: '', detail: '', ms: 0, share: 0, depth: 0 }
