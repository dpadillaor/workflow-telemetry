// Comandos con nombre propio que usan dos partes del mod: el clasificador de tiempos
// (telemetry/categories.ts) y los grupos del semáforo (lock/groups.ts). Una sola lista de cada.

/** El quality gate: el script de comprobación completo y su verbo de paquete. */
export const GATE_SCRIPTS: readonly string[] = ['check.sh']
export const GATE_VERBS: readonly string[] = ['verify']

/** Base de datos: scripts que la montan o la reinician, y verbos de paquete que la migran o generan. */
export const DB_SCRIPTS: readonly string[] = ['scratch-db.sh', 'db-reset.sh']
export const DB_VERBS: readonly string[] = ['db:generate', 'db:migrate', 'db:migrate:check', 'db:reset']

/** Verbos de un gestor de paquetes (`pnpm install`) que instalan dependencias. */
export const INSTALL_VERBS: readonly string[] = ['install', 'i', 'ci', 'add']
