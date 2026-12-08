// La configuración de cada proyecto: `<raíz del repo>/.claude/workflow-telemetry.json`.
// Dice qué comandos propios del proyecto comparten un lock (`locks`) y en qué categoría de tiempo
// caen (`categories`); se suman a los de por defecto. Aquí solo se lee y se valida: el semáforo y
// el clasificador reciben los patrones como datos.
//
// {
//   "locks": { "quality-and-db": ["scripts/check.sh", "pnpm verify", "pnpm db:*"] },
//   "categories": { "gate": ["scripts/check.sh", "pnpm verify"], "db": ["pnpm db:*"] }
// }

import type { EngineInterface } from 'claude-code'

import type { LockPatterns } from './lock/groups'
import { repoRootOf } from './paths'
import { BASH_CATEGORIES } from './telemetry/categories'
import type { CategoryId, CategoryPatterns } from './telemetry/categories'

export const PROJECT_CONFIG_PATH = '.claude/workflow-telemetry.json'
/** Cada cuánto, como mucho, se mira si el fichero cambió (o la raíz): un `stat`, no una lectura por Bash. */
export const PROJECT_REFRESH_MS = 3000

export type ProjectConfig = { readonly locks: LockPatterns; readonly categories: CategoryPatterns }

/** Sin fichero (o con uno inválido): solo lo de por defecto. */
export const NO_PROJECT_CONFIG: ProjectConfig = Object.freeze({ locks: Object.freeze({}), categories: Object.freeze({}) })

/** El resultado de leer el fichero: la configuración (o nada si es inválido) y de qué avisar. */
export type Parsed = { config: ProjectConfig | undefined; problems: string[] }

/** Un nombre de grupo va en el nombre del fichero del lock. */
const GROUP_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/

/**
 * Valida el texto del fichero. JSON roto o tipos que no son los esperados: inválido entero.
 * Claves desconocidas (arriba, o una categoría que no existe): se avisan y se ignoran.
 */
export function parseProjectConfig(text: string): Parsed {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (err) {
    return { config: undefined, problems: [`invalid JSON (${(err as Error).message})`] }
  }
  if (!isObject(json)) return { config: undefined, problems: ['expected an object'] }
  const problems: string[] = []
  const unknown = Object.keys(json).filter(k => k !== 'locks' && k !== 'categories')
  const locks = patternMap(json.locks, 'locks', problems)
  const categories = patternMap(json.categories, 'categories', problems)
  if (!locks || !categories) return { config: undefined, problems }
  for (const name of Object.keys(locks)) if (!GROUP_NAME.test(name)) problems.push(`locks: “${name}” is not a valid group name (letters, digits, - _ .)`)
  if (problems.length > 0) return { config: undefined, problems }
  for (const id of Object.keys(categories)) {
    if (BASH_CATEGORIES.has(id as CategoryId)) continue
    unknown.push(`categories.${id}`)
    delete categories[id]
  }
  if (unknown.length > 0) problems.push(`unknown keys ignored: ${unknown.join(', ')}`)
  return { config: { locks, categories }, problems }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** `{ nombre: ["patrón", …] }`; undefined (y el problema anotado) si no tiene esa forma. */
function patternMap(v: unknown, key: string, problems: string[]): Record<string, string[]> | undefined {
  if (v === undefined) return {}
  if (!isObject(v)) {
    problems.push(`${key}: expected an object of pattern lists`)
    return undefined
  }
  // Sin prototipo: un nombre como `__proto__` o `constructor` (el fichero lo escribe el repo) es una clave más.
  const out: Record<string, string[]> = Object.create(null) as Record<string, string[]>
  for (const [name, list] of Object.entries(v)) {
    if (!Array.isArray(list) || !list.every(p => typeof p === 'string' && p.trim() !== '')) {
      problems.push(`${key}.${name}: expected a list of non-empty strings`)
      return undefined
    }
    out[name] = list as string[]
  }
  return out
}

/** Lo leído del fichero, para no volver a leerlo mientras no cambie. */
export type ProjectSource = {
  config: ProjectConfig
  /** La raíz y la versión (mtime y tamaño) del fichero leído; `absent` si no estaba. */
  key: string | undefined
  checkedAt: number
  refreshMs: number
  /** Versiones del fichero de las que ya se avisó: un aviso por versión. */
  warned: Set<string>
  pending: Promise<ProjectConfig> | undefined
}

export function createProjectSource(refreshMs = PROJECT_REFRESH_MS): ProjectSource {
  return { config: NO_PROJECT_CONFIG, key: undefined, checkedAt: -Infinity, refreshMs, warned: new Set(), pending: undefined }
}

/** Lo que hace falta del engine para leer el fichero: así se prueba sin él. */
export type ProjectFiles = {
  /** La carpeta de la sesión; undefined si no se sabe. */
  root: () => Promise<string | undefined>
  /** El `stat` del fichero; undefined si no existe. */
  stat: (path: string) => Promise<{ kind: string; size: number; mtimeMs: number; version?: number } | undefined>
  read: (path: string) => Promise<string | undefined>
  warn: (text: string) => void
}

/** Los ficheros del proyecto a través del engine. */
export function engineFiles($: EngineInterface): ProjectFiles {
  return {
    root: () => $.session.root().catch(() => undefined),
    stat: path => $.fs.stat(path).catch(() => undefined),
    read: path => $.fs.read(path).catch(() => undefined),
    warn: text => {
      try {
        $.ui.toast(text)
      } catch {
        // Sin dónde avisar: el fichero se ignora igual.
      }
    },
  }
}

/** Lo último leído, sin mirar el disco. */
export function currentProjectConfig(src: ProjectSource): ProjectConfig {
  return src.config
}

/**
 * La configuración del proyecto, al día: mira la raíz y el `stat` del fichero como mucho cada
 * `refreshMs` (o siempre con `force`), y solo lo vuelve a leer si cambió.
 */
export async function projectConfig(files: ProjectFiles, src: ProjectSource, force = false): Promise<ProjectConfig> {
  if (!force && performance.now() - src.checkedAt < src.refreshMs) return src.config
  if (src.pending) return src.pending
  src.checkedAt = performance.now()
  src.pending = refresh(files, src).finally(() => {
    src.pending = undefined
  })
  return src.pending
}

async function refresh(files: ProjectFiles, src: ProjectSource): Promise<ProjectConfig> {
  const dir = await files.root()
  if (typeof dir !== 'string' || dir === '') return src.config
  const path = `${repoRootOf(dir)}/${PROJECT_CONFIG_PATH}`
  const st = await files.stat(path)
  if (!st || st.kind !== 'file') {
    src.key = `${path}:absent`
    src.config = NO_PROJECT_CONFIG
    return src.config
  }
  const key = `${path}:${st.mtimeMs}:${st.size}:${st.version ?? ''}`
  if (key === src.key) return src.config
  const text = await files.read(path)
  if (typeof text !== 'string') return src.config
  const { config, problems } = parseProjectConfig(text)
  src.key = key
  src.config = config ?? NO_PROJECT_CONFIG
  if (problems.length > 0 && !src.warned.has(key)) {
    src.warned.add(key)
    const what = config ? problems.join('; ') : `ignored, using defaults: ${problems.join('; ')}`
    files.warn(`⚙ ${PROJECT_CONFIG_PATH}: ${what}`)
  }
  return src.config
}
