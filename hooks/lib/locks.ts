// Semáforo entre agentes y sesiones: un fichero de lock por (repo, grupo),
// creado de forma atómica con `$.fs.write(..., { ifVersion: 0 })`.

import type { EngineInterface } from 'claude-code'

import { RUNNERS, segments, unwrap } from './classify'

export type LockGroup = 'quality-and-db' | 'deps'

const QUALITY_AND_DB = [
  /(^|\/)check\.sh$/,
  /(^|\/)scratch-db\.sh$/,
  /(^|\/)db-reset\.sh$/,
]
const QUALITY_VERBS = new Set(['verify', 'db:migrate:check', 'db:generate', 'db:migrate', 'db:reset'])

/** El grupo de recurso compartido que usa un comando, si usa alguno. */
export function lockGroupOf(command: string): LockGroup | undefined {
  let group: LockGroup | undefined
  for (const seg of segments(command)) {
    const t = unwrap(seg)
    const [head = '', verb = '', arg = ''] = t
    if (QUALITY_AND_DB.some(re => re.test(head))) return 'quality-and-db'
    // El verbo solo cuenta tras un gestor de paquetes: `rg verify src/` o `echo db:migrate` no.
    const isRunner = RUNNERS.has(head)
    if (QUALITY_VERBS.has(head) || (isRunner && QUALITY_VERBS.has(verb))) return 'quality-and-db'
    if ((head === 'prisma' && (verb === 'generate' || verb === 'migrate')) || (isRunner && verb === 'prisma' && arg === 'generate')) return 'quality-and-db'
    if (isRunner && ['install', 'i', 'ci', 'add'].includes(verb)) group = 'deps'
  }
  return group
}

/** FNV-1a de 32 bits en hex: estable y sin dependencias. */
export function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

export function lockPath(dir: string, repoRoot: string, group: LockGroup): string {
  return `${dir.replace(/\/$/, '')}/claude-lock-${hash(repoRoot)}-${group}.lock`
}

export type Held = { path: string; version: number }
export type AcquireResult =
  | { held: Held; waitedMs: number; queued: boolean }
  | { held: undefined; waitedMs: number; queued: boolean; timedOut: true }

type AcquireOptions = {
  path: string
  owner: string
  timeoutMs: number
  staleMs: number
  pollMs: number
  signal?: AbortSignal
  onQueued: (holder: string) => void
}

async function tryCreate($: EngineInterface, path: string, owner: string): Promise<Held | undefined> {
  try {
    const body = JSON.stringify({ owner, at: Date.now() })
    const r = await $.fs.write(path, body, { ifVersion: 0 })
    return r.isSet ? { path, version: r.version } : undefined
  } catch {
    return undefined
  }
}

async function holderOf($: EngineInterface, path: string): Promise<{ owner: string; ageMs: number; version?: number } | undefined> {
  try {
    const st = await $.fs.stat(path)
    const text = await $.fs.read(path)
    const owner = typeof text === 'string' ? (JSON.parse(text) as { owner?: string }).owner ?? '?' : '?'
    return { owner, ageMs: Date.now() - st.mtimeMs, version: st.version }
  } catch {
    return undefined
  }
}

/** Espera en cola hasta tener el lock, o hasta el timeout. */
export async function acquire($: EngineInterface, o: AcquireOptions): Promise<AcquireResult> {
  const start = performance.now()
  let queued = false
  for (;;) {
    const held = await tryCreate($, o.path, o.owner)
    const waitedMs = performance.now() - start
    if (held) return { held, waitedMs, queued }
    const holder = await holderOf($, o.path)
    if (holder && holder.ageMs > o.staleMs && holder.version !== undefined) {
      // Lock abandonado (sesión caída): se libera y se reintenta.
      await $.fs.remove(o.path, { ifVersion: holder.version }).catch(() => undefined)
      continue
    }
    if (!queued) {
      queued = true
      o.onQueued(holder?.owner ?? '?')
    }
    if (waitedMs > o.timeoutMs) return { held: undefined, waitedMs, queued, timedOut: true }
    await $.clock.sleep(o.pollMs, { signal: o.signal })
  }
}

export async function release($: EngineInterface, held: Held | undefined): Promise<void> {
  if (!held) return
  await $.fs.remove(held.path, { ifVersion: held.version }).catch(() => undefined)
}
