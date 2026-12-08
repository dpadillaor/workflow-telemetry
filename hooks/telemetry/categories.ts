// Tabla única de categorías de tiempo: cada línea del panel es una entrada.
// Añadir una categoría es añadir una entrada aquí; el clasificador de Bash y el árbol la leen.

import { DB_SCRIPTS, DB_VERBS, GATE_SCRIPTS, GATE_VERBS, INSTALL_VERBS } from '../shell/commands'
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

/** Una entrada de la tabla tal como se escribe. */
type CategorySpec = {
  id: CategoryId
  /** Emoji y texto, tal como sale en el panel. */
  label: string
  /** Ejecutables o scripts de paquete (ya sin envoltorios) que caen aquí. */
  commands?: readonly string[]
  /** Prefijos de nombre de script (`test:unit`, `db:seed`). */
  prefixes?: readonly string[]
  /** Verbos de un gestor de paquetes (`pnpm install`) que caen aquí. */
  runnerVerbs?: readonly string[]
  /**
   * Subórdenes que deciden la categoría cuando el comando no tiene otra o es un linter
   * (`cargo fmt`, `ruff format`); frente a cualquier otra gana el comando (`prisma format` es db).
   */
  subcommands?: readonly string[]
  /** Herramientas (no Bash) que caen aquí. */
  tools?: (tool: string) => boolean
  /** Si la línea lista al lado lo que más tiempo comió; Thinking no, es una sola cosa. */
  hideDetail?: boolean
}

export type CategoryDef = CategorySpec & {
  /**
   * Su puesto en la tabla (1 la primera): cuando un Bash encadena varias cosas
   * (`cd x && pnpm test`) gana la de número menor. Solo ordena las categorías de Bash.
   */
  priority: number
}

/** Comandos cuyo detalle lleva también la suborden: `git status`, `gh pr`, `prisma generate`. */
export const VERB_COMMANDS: ReadonlySet<string> = new Set(['git', 'gh', 'prisma'])

const FORMATTERS = ['oxfmt', 'prettier', 'format', 'fmt', 'gofmt', 'black', 'rustfmt']

// El orden es la prioridad: primero las categorías de Bash (la de arriba gana), luego las de
// herramientas y fases del modelo, que no compiten con nada.
const TABLE: readonly CategorySpec[] = [
  { id: 'gate', label: '🚦 Quality gate', commands: [...GATE_VERBS, ...GATE_SCRIPTS] },
  {
    id: 'tests', label: '🧪 Tests', prefixes: ['test:'],
    commands: ['vitest', 'jest', 'pytest', 'test', 'playwright', 'e2e', 'mocha', 'test-fast.sh'],
  },
  { id: 'db', label: '💾 DB/schema', prefixes: ['db:'], commands: ['prisma', ...DB_VERBS, 'db:push', 'db:seed', ...DB_SCRIPTS] },
  // Types: que los tipos cuadren. Lint: errores y malas prácticas. Format: el formato del código.
  { id: 'types', label: '🔤 Types', prefixes: ['typecheck', 'types'], commands: ['tsc', 'typecheck', 'mypy', 'pyright', 'vue-tsc'] },
  { id: 'lint', label: '🧹 Lint', prefixes: ['lint'], commands: ['oxlint', 'eslint', 'ruff', 'biome', 'spec:check', 'lint', 'clippy', 'golangci-lint'] },
  { id: 'format', label: '🎨 Format', prefixes: ['format'], commands: FORMATTERS, subcommands: FORMATTERS },
  {
    id: 'deps', label: '📦 Deps/build', prefixes: ['build'],
    commands: ['docker', 'docker-compose', 'build', 'tsup', 'vite', 'webpack', 'make'],
    runnerVerbs: [...INSTALL_VERBS, 'remove', 'update', 'up'],
  },
  { id: 'gh', label: '🐙 GitHub (gh)', commands: ['gh'] },
  { id: 'git', label: '🌿 Git', commands: ['git', 'git-cleanup.sh'] },
  // Python: generar el script (fase del modelo) más ejecutarlo (Bash); el clasificador lo reconoce aparte.
  { id: 'python', label: '🐍 Python' },
  // Escribir: todo lo que cambia ficheros en tu ordenador. Las herramientas (Edit, Write…) y los Bash
  // que crean, cambian, mueven o borran ficheros (`rm`, `cp`, `cat > f`, `sed -i`…) suman en la misma
  // línea; qué Bash escribe lo decide el clasificador. Por encima de leer y de otros: `cat f | tee out` escribe.
  { id: 'writing', label: '📝 Writing', tools: t => WRITE_TOOLS.has(t) },
  // Leer y buscar: las herramientas y los Bash que solo leen suman en la misma línea.
  // Los filtros (sort, uniq, cut, jq, tr…) también leen: `grep x f | sort | uniq -c` sigue siendo lectura.
  {
    id: 'read', label: '📖 Read/search',
    commands: ['cat', 'head', 'tail', 'less', 'grep', 'rg', 'find', 'fd', 'ls', 'tree', 'wc', 'stat', 'file', 'du', 'sort', 'uniq', 'cut', 'jq', 'tr'],
    tools: t => ['Read', 'Grep', 'Glob', 'LS', 'NotebookRead'].includes(t),
  },
  { id: 'other', label: '🔧 Other' },
  { id: 'web', label: '🌐 Web', tools: t => t === 'WebFetch' || t === 'WebSearch' || t === 'web-fetch' },
  { id: 'skills', label: '🧩 Skills/MCP', tools: t => t === 'Skill' || t.startsWith('mcp__') },
  { id: 'otherTools', label: '🔧 Other tools' },
  { id: 'thinking', label: '🧠 Thinking', hideDetail: true },
]

/** La tabla, ya en orden de prioridad. */
export const CATEGORIES: readonly CategoryDef[] = TABLE.map((c, i) => ({ ...c, priority: i + 1 }))

const BY_ID = new Map(CATEGORIES.map(c => [c.id, c]))

export function categoryDef(id: CategoryId): CategoryDef {
  return BY_ID.get(id) ?? (BY_ID.get('other') as CategoryDef)
}

export const CATEGORY_LABEL = Object.fromEntries(CATEGORIES.map(c => [c.id, c.label])) as Record<CategoryId, string>

/** Herramienta → categoría ya calculada: el árbol la pide en cada refresco. */
const TOOL_CATEGORY = new Map<string, CategoryId | undefined>()

/** La categoría de una herramienta que no es Bash; undefined si su tiempo es de otro (un subagente). */
export function categoryOfTool(tool: string): CategoryId | undefined {
  if (TOOL_CATEGORY.has(tool)) return TOOL_CATEGORY.get(tool)
  const id = SUBAGENT_TOOLS.has(tool) ? undefined : (CATEGORIES.find(c => c.tools?.(tool))?.id ?? 'otherTools')
  TOOL_CATEGORY.set(tool, id)
  return id
}

/** Clave de una herramienta en las estadísticas: su nombre, o `bash:<categoría>:<sub>` para Bash. */
export function toolKey(tool: string, bash?: { category: CategoryId; sub: string }): string {
  return bash ? `bash:${bash.category}:${bash.sub}` : tool
}

export type ParsedKey = { readonly category: CategoryId | undefined; readonly leaf: string }

/** Clave → categoría y nombre ya calculados: las claves de una sesión son pocas y se repiten. */
const PARSED = new Map<string, ParsedKey>()

/** Lo contrario de `toolKey`: en qué categoría cae y con qué nombre sale en el detalle. */
export function parseToolKey(key: string): ParsedKey {
  let r = PARSED.get(key)
  if (!r) {
    r = parseKey(key)
    PARSED.set(key, r)
  }
  return r
}

function parseKey(key: string): ParsedKey {
  if (!key.startsWith('bash:')) return { category: categoryOfTool(key), leaf: key }
  const [, id = '', ...sub] = key.split(':')
  return { category: BY_ID.has(id as CategoryId) ? (id as CategoryId) : 'other', leaf: sub.join(':') }
}
