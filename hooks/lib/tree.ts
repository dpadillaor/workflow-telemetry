// Árbol de agentes: cada agente con sus categorías de tiempo y, colgando,
// los subagentes que lanzó. Puro: lo usa el panel.

import type { TreeLine, TreeNode } from '../../types'
import { CATEGORY_LABEL } from './classify'
import type { Category } from './classify'
import { MAIN, labelOf, lifeOf, modelTag } from './stats'
import type { Bucket, LoopStats, Stats } from './stats'

/** Herramientas que no son Bash, agrupadas por para qué sirven. */
const TOOL_GROUPS: [string, (t: string) => boolean][] = [
  ['📖 leer/buscar', t => ['Read', 'Grep', 'Glob', 'LS', 'NotebookRead'].includes(t)],
  ['✏️ editar', t => ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(t)],
  ['🌐 web', t => ['WebFetch', 'WebSearch'].includes(t) || t === 'web-fetch'],
  ['🙋 esperar respuesta', t => t === 'AskUserQuestion'],
  ['🧩 skills/MCP', t => t === 'Skill' || t.startsWith('mcp__')],
]
/** Su tiempo ya está en el subagente hijo: no se cuenta dos veces. */
const SUBAGENT_TOOLS = new Set(['Agent', 'Task'])

type Cat = { label: string; ms: number; leaves: { name: string; b: Bucket }[] }

function groupOf(key: string): string | undefined {
  if (key.startsWith('bash:')) return CATEGORY_LABEL[key.split(':')[1] as Category] ?? '🔧 otros'
  if (SUBAGENT_TOOLS.has(key)) return undefined
  return TOOL_GROUPS.find(([, test]) => test(key))?.[0] ?? '🔧 otras herramientas'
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
  put('🧠 pensar', 'thinking', l.phases.thinking)
  put('✍️ escribir', 'texto', l.phases.writing)
  put('✍️ escribir', 'argumentos', l.phases.toolArgs)
  put('⏳ esperar a la API', 'primer token', l.phases.waiting)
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
    .sort((a, b) => b.b.ms - a.b.ms)
    .slice(0, 2)
    .map(x => (x.b.calls ? `${x.name} ×${x.b.calls}` : x.name))
    .join(', ')
}

const MIN_SHARE = 0.02

function agentNode(s: Stats, l: LoopStats, now: number): TreeNode {
  const ms = l.id === MAIN ? now - s.startedAt : lifeOf(l, now)
  const kids = [...s.loops.values()].filter(k => k.id !== MAIN && (k.parentId ?? MAIN) === l.id)
  const cats = categories(l)
  const shown = cats.filter(c => c.ms >= 1000 && c.ms >= ms * MIN_SHARE)
  const hidden = cats.filter(c => !shown.includes(c))
  const children: TreeNode[] = shown.map(c => ({ kind: 'cat', label: c.label, detail: topOf(c), ms: c.ms, children: [] }))
  const restMs = hidden.reduce((a, c) => a + c.ms, 0)
  if (restMs >= 1000) children.push({ kind: 'cat', label: `· ${hidden.length} más`, detail: '', ms: restMs, children: [] })
  const subs = kids
    .map(k => agentNode(s, k, now))
    .sort((a, b) => (a.status === 'running') === (b.status === 'running') ? b.ms - a.ms : a.status === 'running' ? -1 : 1)
  return { kind: 'agent', label: labelOf(l), detail: '', ms, status: l.status, model: modelTag(l), children: [...children, ...subs] }
}

export function buildTree(s: Stats, now: number): TreeNode {
  return agentNode(s, s.loops.get(MAIN) ?? [...s.loops.values()][0]!, now)
}

/** Aplana el árbol en líneas con sus ramas (├─ │ └─). */
export function flatten(node: TreeNode, parentMs = node.ms, prefix = '', isLast = true, isRoot = true): TreeLine[] {
  const branch = isRoot ? '' : `${prefix}${isLast ? '└─ ' : '├─ '}`
  const line: TreeLine = {
    branch,
    kind: node.kind,
    label: node.label,
    detail: node.detail,
    ms: node.ms,
    share: parentMs > 0 ? Math.min(1, node.ms / parentMs) : 0,
    status: node.status,
    model: node.model,
    depth: branch.length,
  }
  const childPrefix = isRoot ? '' : `${prefix}${isLast ? '   ' : '│  '}`
  const out = [line]
  node.children.forEach((c, i) => out.push(...flatten(c, node.ms, childPrefix, i === node.children.length - 1, false)))
  return out
}
