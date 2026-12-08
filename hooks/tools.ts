// Nombres de herramientas que usan varias partes del mod: una sola lista para cada cosa.

/** Herramientas que escriben ficheros: generar su contenido cuenta como escribir. */
export const WRITE_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

/** Herramientas que trabajan sobre un fichero dado por ruta (Glob y Grep no: su patrón puede salir de la carpeta). */
export const FILE_TOOLS: ReadonlySet<string> = new Set(['Read', ...WRITE_TOOLS])

/** Lanzar un subagente: su tiempo es del hijo, el padre solo espera. */
export const SUBAGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task'])

/** La ruta del fichero de una herramienta de ficheros (`file_path` o `notebook_path`), si la trae. */
export function filePathOf(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) return undefined
  const rec = input as Record<string, unknown>
  const raw = rec.file_path ?? rec.notebook_path
  return typeof raw === 'string' && raw !== '' ? raw : undefined
}
