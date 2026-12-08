# workflow-telemetry

Mod de Claude Code que junta tres cosas para flujos con varios agentes en paralelo y sin CI externa:

1. **Telemetría de tiempos.** Agente principal y cada subagente por separado: fases del modelo (espera del primer token, 🧠 thinking, ✍️ texto, 🛠 argumentos de herramientas), herramientas por nombre y `Bash` clasificado por intención (quality-gate, git, gh, lint/types, tests, db, deps/build, otros), quitando envoltorios como `pnpm exec`, `npx`, `uv run`, `corepack` o `bash scripts/x.sh`.
2. **Auto-aprobación segura.** Convierte en `allow` las preguntas de permiso (nunca un `deny`) para leer/editar dentro de `tooling/` del repo (o de un worktree en `.claude/worktrees/*`), `git worktree list` y `git worktree remove [--force] <ruta>` con la ruta dentro de `.claude/worktrees/`. Comandos encadenados (`;`, `&&`, `|`, `$(…)`) nunca se aprueban.
3. **Semáforo entre agentes.** Lock atómico en `/tmp/claude-lock-<hash-repo>-<grupo>.lock` (atómico entre sesiones que comparten `~/.claude`). Grupo `quality-and-db`: `check.sh`, `verify`, `db:migrate:check`, `db:generate`, `prisma generate`, `scratch-db.sh`. Grupo `deps`: `pnpm/npm install`. El segundo espera en cola (sondeo cada 500 ms, 8 min máx.; luego se ejecuta sin lock y avisa). El lock se libera al terminar, falle o se cancele; uno de más de 20 min se considera abandonado.

## Uso

- **Panel a la derecha** (se abre solo al empezar si el terminal es ancho; `/tiempos` lo abre siempre; `ctrl+x` cambia de panel). Un árbol: cada agente con sus categorías de tiempo y, colgando, los subagentes que lanzó; `●` corriendo, `✓` terminado; tiempo y barra relativa al padre:

  ```
  main                                   12:30 ████████
  ├─ 🧠 pensar                            4:10 ███░░░░░
  ├─ 🚦 quality-gate  check.sh --fast ×4  1:20 █░░░░░░░
  └─ ✓ general-purpose (wt) · Build feature X 5:20 ███░░░░░
     ├─ 🧪 tests  pnpm vitest ×6          0:50 █░░░░░░░
     └─ ● code-reviewer · Revisa el diff… 0:55 █░░░░░░░
        └─ 📖 leer/buscar  Read ×12       0:20 ███░░░░░
  ```
  Cada agente lleva su modelo y esfuerzo (`opus 5.5 · high`, `sonnet 5.5 · medium`, `haiku 5.5`), con un color por familia; es el de su última petición, así que refleja un fallback.
  Nombre de un subagente: su `name`, si no su descripción, si no el tipo y las primeras palabras de su prompt. Categorías por debajo del 2 % del agente se agrupan en «· N más».
- Barra de estado bajo el prompt: `⏱ 12m 30s | 🧠 4m 10s | 🤖 5m 20s (3, 1 vivos) | 🚦 1m 45s | 🧪 50s | 🌿 25s`
- `/tiempos reset`: contadores a cero.

Opciones en `/config` (o `pluginConfigs` en settings): `statusLine`, `autoApprove`, `autoApproveDirs`, `worktreeDirs`, `lock`, `lockDir`, `lockTimeoutMinutes`.

## Límites conocidos

- El tiempo de herramienta se mide desde que el permiso está concedido hasta que termina (`tool.run`), así que no incluye lo que tardas en aprobar.
- Las llamadas en paralelo se suman: el total por categoría puede superar el reloj.
- Un `Bash` con `run_in_background` no toma lock (la llamada vuelve al instante).
- Los contadores viven en memoria: una recarga del mod los pone a cero.

## Instalación

En una sesión de Claude Code en el terminal:

```
/plugin install workflow-telemetry --marketplace dpadillaor/workflow-telemetry
```

Desde una shell:

```
claude plugin install workflow-telemetry --marketplace dpadillaor/workflow-telemetry
```

En la app de escritorio: + junto a la caja del prompt → Plugins → Add marketplace con `dpadillaor/workflow-telemetry` → Add plugin.

Para desarrollarlo desde una copia local (se lee la carpeta en vivo; tras editar, `/reload-plugins`):

```
claude plugin marketplace add ~/repos/workflow-telemetry
claude plugin install workflow-telemetry@workflow-telemetry
```
