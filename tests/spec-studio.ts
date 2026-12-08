// El fichero de proyecto de spec-studio (`.claude/workflow-telemetry.json`), igual que el del repo:
// los tests que usan sus nombres (check.sh, pnpm verify, db:*) lo cargan como lo haría el mod.

import { lockGroupOf, lockGroups } from '../hooks/lock/groups'
import { parseProjectConfig } from '../hooks/project-config'
import type { ProjectConfig } from '../hooks/project-config'
import { categoryRules } from '../hooks/telemetry/categories'
import { classifyBash } from '../hooks/telemetry/classify'
import type { Classified } from '../hooks/telemetry/classify'

export const SPEC_STUDIO_JSON = `
{
  "locks": {
    "quality-and-db": [
      "scripts/check.sh",
      "pnpm verify",
      "scripts/scratch-db.sh",
      "scripts/db-reset.sh",
      "pnpm db:*",
      "prisma generate",
      "prisma migrate"
    ]
  },
  "categories": {
    "gate": ["scripts/check.sh --fast", "scripts/check.sh", "pnpm verify"],
    "tests": ["scripts/test-fast.sh"],
    "db": ["scripts/scratch-db.sh", "scripts/db-reset.sh", "pnpm db:*"],
    "lint": ["pnpm spec:check"],
    "git": ["scripts/git-cleanup.sh"]
  }
}
`

export const SPEC_STUDIO: ProjectConfig = parseProjectConfig(SPEC_STUDIO_JSON).config as ProjectConfig

/** Clasifica con los patrones de spec-studio sumados a los de por defecto. */
export function classifySpec(command: string): Classified {
  return classifyBash(command, categoryRules(SPEC_STUDIO.categories))
}

/** El grupo del semáforo con los grupos de spec-studio sumados a los de por defecto. */
export function lockGroupSpec(command: string): string | undefined {
  return lockGroupOf(command, lockGroups(SPEC_STUDIO.locks))
}

/** Dónde busca el mod el fichero del proyecto en un repo con raíz `root`. */
export const projectFileOf = (root: string): string => `${root}/.claude/workflow-telemetry.json`

/** El `stat` del fichero de spec-studio, como lo devolvería el disco. */
export const SPEC_STUDIO_STAT = { kind: 'file', size: SPEC_STUDIO_JSON.length, mtimeMs: 1, isLink: false, version: 1 } as const
