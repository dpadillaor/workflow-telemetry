// Comandos con nombre propio que usan dos partes del mod: el clasificador de tiempos
// (telemetry/categories.ts) y los grupos del semáforo (lock/groups.ts). Una sola lista de cada.
// Lo propio de un proyecto (su quality gate, sus scripts de base de datos) no va aquí:
// va en su `.claude/workflow-telemetry.json` (project-config.ts).

/** Verbos de un gestor de paquetes (`pnpm install`) que instalan dependencias. */
export const INSTALL_VERBS: readonly string[] = ['install', 'i', 'ci', 'add']
