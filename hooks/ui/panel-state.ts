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

export type PanelState = { collapsed: ReadonlySet<string>; expanded: ReadonlySet<string>; view: PanelView }

/** La clave de una categoría de un agente en la lista de desplegadas. */
export function expandKey(agentId: string, categoryId: string): string {
  return `${agentId}|${categoryId}`
}

export async function readPanel($: EngineInterface): Promise<PanelState> {
  const [collapsed, expanded, view] = await Promise.all([read($, collapsedAtom), read($, expandedAtom), read($, viewAtom)])
  // Un valor de una versión anterior (el detalle de una categoría) se lee como el árbol.
  return { collapsed: new Set(collapsed), expanded: new Set(expanded), view: PANEL_VIEWS.includes(view) ? view : 'tree' }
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

/** Cambia de pestaña. */
export async function showView($: EngineInterface, view: PanelView): Promise<void> {
  await update($, viewAtom, () => view)
}

/** Un /clear: todo desplegado, ninguna categoría abierta, y la pestaña Tree. */
export async function resetPanel($: EngineInterface): Promise<void> {
  await Promise.all([update($, collapsedAtom, () => []), update($, expandedAtom, () => []), update($, viewAtom, () => 'tree' as PanelView)])
}
