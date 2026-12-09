// Lo que el panel recuerda entre dibujos: agentes plegados, categorías desplegadas y qué pestaña
// enseña (Tree, Calls, Slowest o Groups). Todo vuelve a su valor inicial con un /clear.

import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { PanelView } from '../../types'
import { toggled } from './collapse'

/** Los agentes plegados, por id. Por defecto ninguno: todo desplegado. */
const collapsedAtom = atom({ plugin: 'workflow-telemetry', key: 'collapsed' } as const, [] as string[])
/** Las categorías desplegadas (`expandKey`). Por defecto ninguna. */
const expandedAtom = atom({ plugin: 'workflow-telemetry', key: 'expanded' } as const, [] as string[])
/** La pestaña del panel. */
const viewAtom = atom({ plugin: 'workflow-telemetry', key: 'view' } as const, 'tree' as PanelView)
/** El agente que se ve en Calls, Slowest y Groups (uno para las tres); `''`: todos. */
const agentFilterAtom = atom({ plugin: 'workflow-telemetry', key: 'agentFilter' } as const, '')

/** `agentFilter`: el agente elegido en Calls, Slowest y Groups, o undefined para todos. */
export type PanelState = { collapsed: ReadonlySet<string>; expanded: ReadonlySet<string>; view: PanelView; agentFilter?: string }

/** La clave de una categoría de un agente en la lista de desplegadas. */
export function expandKey(agentId: string, categoryId: string): string {
  return `${agentId}|${categoryId}`
}

export async function readPanel($: EngineInterface): Promise<PanelState> {
  const [collapsed, expanded, view, agentFilter] = await Promise.all([read($, collapsedAtom), read($, expandedAtom), read($, viewAtom), read($, agentFilterAtom)])
  // Un valor de una versión anterior (el detalle de una categoría) se lee como el árbol.
  return { collapsed: new Set(collapsed), expanded: new Set(expanded), view: PANEL_VIEWS.includes(view) ? view : 'tree', agentFilter: agentFilter || undefined }
}

/** Las pestañas, en su orden. */
export const PANEL_VIEWS: readonly PanelView[] = ['tree', 'calls', 'slowest', 'groups']

/** Pliega o despliega un agente (desde el botón de su fila). */
export async function toggleAgent($: EngineInterface, id: string): Promise<void> {
  await update($, collapsedAtom, list => toggled(list, id))
}

/** Despliega o pliega una categoría de un agente (desde el botón de su línea). */
export async function toggleCategory($: EngineInterface, agentId: string, categoryId: string): Promise<void> {
  await update($, expandedAtom, list => toggled(list, expandKey(agentId, categoryId)))
}

/** Cuántas categorías de un agente están desplegadas. */
export function openCount(expanded: ReadonlySet<string>, agentId: string): number {
  const prefix = expandKey(agentId, '')
  return [...expanded].filter(k => k.startsWith(prefix)).length
}

/** Pliega de una vez las categorías desplegadas de un agente (el `−` de su primera categoría); las de los demás siguen. */
export async function collapseCategories($: EngineInterface, agentId: string): Promise<void> {
  const prefix = expandKey(agentId, '')
  await update($, expandedAtom, list => (list.some(k => k.startsWith(prefix)) ? list.filter(k => !k.startsWith(prefix)) : list))
}

/** Cambia de pestaña. */
export async function showView($: EngineInterface, view: PanelView): Promise<void> {
  await update($, viewAtom, () => view)
}

/**
 * El agente siguiente (`step` 1) o anterior (-1) en el selector de Calls, Slowest y Groups: todos, y luego `ids` en su
 * orden, en círculo. Uno que ya no está en la lista cuenta como «todos».
 */
export async function cycleAgentFilter($: EngineInterface, ids: readonly string[], step: 1 | -1): Promise<void> {
  await update($, agentFilterAtom, cur => nextOption(ids, cur, step))
}

/** La opción de al lado en `['', ...ids]`, en círculo. */
export function nextOption(ids: readonly string[], cur: string, step: 1 | -1): string {
  const options = ['', ...ids]
  const at = Math.max(0, options.indexOf(cur))
  return options[(at + step + options.length) % options.length] ?? ''
}

/** Un /clear: todo desplegado, ninguna categoría abierta, la pestaña Tree y el filtro con todos. */
export async function resetPanel($: EngineInterface): Promise<void> {
  await Promise.all([
    update($, collapsedAtom, () => []),
    update($, expandedAtom, () => []),
    update($, viewAtom, () => 'tree' as PanelView),
    update($, agentFilterAtom, () => ''),
  ])
}
