// Tabla única de categorías de tiempo: cada línea del panel es una entrada.
// Añadir una categoría es añadir una entrada aquí; el clasificador de Bash y el árbol la leen.

import { SUBAGENT_TOOLS, WRITE_TOOLS } from '../tools'

export type CategoryId =
  | 'gate'
  | 'tests'
  | 'db'
  | 'types'
  | 'lint'
  | 'format'
  | 'deps'
  | 'gh'
  | 'git'
  | 'python'
  | 'read'
  | 'other'
  | 'thinking'
  | 'writing'
  | 'web'
  | 'skills'
  | 'otherTools'

export type CategoryDef = {
  id: CategoryId
  /** Emoji y texto, tal como sale en el panel. */
  label: string
  /** Cuando un Bash encadena varias cosas (`cd x && pnpm test`) gana la de número menor. Única. */
  priority: number
  /** Ejecutables o scripts de paquete (ya sin envoltorios) que caen aquí. */
  commands?: readonly string[]
  /** Prefijos de nombre de script (`test:unit`, `db:seed`). */
  prefixes?: readonly string[]
  /** Comandos cuyo detalle lleva también la suborden: `git status`, `prisma generate`. */
  verbCommands?: readonly string[]
  /** Verbos de un gestor de paquetes (`pnpm install`) que caen aquí. */
  runnerVerbs?: readonly string[]
  /**
   * Subórdenes que deciden la categoría aunque el comando sea de otra (`ruff format`, `cargo fmt`),
   * pero solo frente a las categorías de `subcommandsOver` (`prisma format` sigue siendo db).
   */
  subcommands?: readonly string[]
  subcommandsOver?: readonly CategoryId[]
  /** Herramientas (no Bash) que caen aquí. */
  tools?: (tool: string) => boolean
  /** Si la línea lista al lado lo que más tiempo comió; Thinking no, es una sola cosa. */
  hideDetail?: boolean
}

const FORMATTERS = ['oxfmt', 'prettier', 'format', 'fmt', 'gofmt', 'black', 'rustfmt']

export const CATEGORIES: readonly CategoryDef[] = [
  { id: 'gate', label: '🚦 Quality gate', priority: 1, commands: ['verify', 'check.sh'] },
  {
    id: 'tests', label: '🧪 Tests', priority: 2, prefixes: ['test:'],
    commands: ['vitest', 'jest', 'pytest', 'test', 'playwright', 'e2e', 'mocha', 'test-fast.sh'],
  },
  {
    id: 'db', label: '💾 DB/schema', priority: 3, prefixes: ['db:'], verbCommands: ['prisma'],
    commands: ['prisma', 'db:generate', 'db:migrate', 'db:migrate:check', 'db:reset', 'db:push', 'db:seed', 'scratch-db.sh', 'db-reset.sh'],
  },
  // Types: que los tipos cuadren. Lint: errores y malas prácticas. Format: el formato del código.
  { id: 'types', label: '🔤 Types', priority: 4, prefixes: ['typecheck', 'types'], commands: ['tsc', 'typecheck', 'mypy', 'pyright', 'vue-tsc'] },
  { id: 'lint', label: '🧹 Lint', priority: 5, prefixes: ['lint'], commands: ['oxlint', 'eslint', 'ruff', 'biome', 'spec:check', 'lint', 'clippy', 'golangci-lint'] },
  { id: 'format', label: '🎨 Format', priority: 6, prefixes: ['format'], commands: FORMATTERS, subcommands: FORMATTERS, subcommandsOver: ['lint'] },
  {
    id: 'deps', label: '📦 Deps/build', priority: 7, prefixes: ['build'],
    commands: ['docker', 'docker-compose', 'build', 'tsup', 'vite', 'webpack', 'make'],
    runnerVerbs: ['install', 'i', 'add', 'ci', 'remove', 'update', 'up'],
  },
  { id: 'gh', label: '🐙 GitHub (gh)', priority: 8, commands: ['gh'], verbCommands: ['gh'] },
  { id: 'git', label: '🌿 Git', priority: 9, commands: ['git', 'git-cleanup.sh'], verbCommands: ['git'] },
  // Python: generar el script (fase del modelo) más ejecutarlo (Bash); el clasificador lo reconoce aparte.
  { id: 'python', label: '🐍 Python', priority: 10 },
  // Leer y buscar: las herramientas y los Bash que solo leen suman en la misma línea.
  // Los filtros (sort, uniq, cut, jq, tr…) también leen: `grep x f | sort | uniq -c` sigue siendo lectura.
  {
    id: 'read', label: '📖 Read/search', priority: 11,
    commands: ['cat', 'head', 'tail', 'less', 'grep', 'rg', 'find', 'fd', 'ls', 'tree', 'wc', 'stat', 'file', 'du', 'sort', 'uniq', 'cut', 'jq', 'tr'],
    tools: t => ['Read', 'Grep', 'Glob', 'LS', 'NotebookRead'].includes(t),
  },
  { id: 'other', label: '🔧 Other', priority: 12 },
  { id: 'writing', label: '📝 Writing', priority: 13, tools: t => WRITE_TOOLS.has(t) },
  { id: 'web', label: '🌐 Web', priority: 14, tools: t => t === 'WebFetch' || t === 'WebSearch' || t === 'web-fetch' },
  { id: 'skills', label: '🧩 Skills/MCP', priority: 15, tools: t => t === 'Skill' || t.startsWith('mcp__') },
  { id: 'otherTools', label: '🔧 Other tools', priority: 16 },
  { id: 'thinking', label: '🧠 Thinking', priority: 17, hideDetail: true },
]

const BY_ID = new Map(CATEGORIES.map(c => [c.id, c]))

export function categoryDef(id: CategoryId): CategoryDef {
  return BY_ID.get(id) ?? (BY_ID.get('other') as CategoryDef)
}

export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map(c => [c.id, c.label])) as Record<CategoryId, string>

/** Las categorías por prioridad (la de número menor primero). */
export const BY_PRIORITY: readonly CategoryDef[] = [...CATEGORIES].sort((a, b) => a.priority - b.priority)

/** La categoría de una herramienta que no es Bash; undefined si su tiempo es de otro (un subagente). */
export function categoryOfTool(tool: string): CategoryId | undefined {
  if (SUBAGENT_TOOLS.has(tool)) return undefined
  return CATEGORIES.find(c => c.tools?.(tool))?.id ?? 'otherTools'
}

/** Clave de una herramienta en las estadísticas: su nombre, o `bash:<categoría>:<sub>` para Bash. */
export function toolKey(tool: string, bash?: { category: CategoryId; sub: string }): string {
  return bash ? `bash:${bash.category}:${bash.sub}` : tool
}

/** Lo contrario de `toolKey`: en qué categoría cae y con qué nombre sale en el detalle. */
export function parseToolKey(key: string): { category: CategoryId | undefined; leaf: string } {
  if (!key.startsWith('bash:')) return { category: categoryOfTool(key), leaf: key }
  const [, id = '', ...sub] = key.split(':')
  return { category: BY_ID.has(id as CategoryId) ? (id as CategoryId) : 'other', leaf: sub.join(':') }
}
