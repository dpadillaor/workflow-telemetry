# workflow-telemetry

Mod de Claude Code que junta tres cosas para flujos con varios agentes en paralelo y sin CI externa:

1. **Telemetría de tiempos.** Agente principal y cada subagente por separado: fases del modelo (espera del primer token, 🧠 thinking, ✍️ writing de texto y de argumentos de herramientas), herramientas por nombre y `Bash` clasificado por intención (quality-gate, git, gh, lint/types, tests, db, deps/build, otros), quitando envoltorios como `pnpm exec`, `npx`, `uv run`, `corepack` o `bash scripts/x.sh`.
2. **Auto-aprobación segura.** Convierte en `allow` las preguntas de permiso (nunca un `deny`) para leer/editar dentro de `tooling/` del repo (o de un worktree en `.claude/worktrees/*`), `git worktree list` y `git worktree remove [--force] <ruta>` con la ruta dentro de `.claude/worktrees/`. Solo `Read`/`Edit`/`Write`/`MultiEdit`/`NotebookEdit` (no `Glob`/`Grep`, cuyo patrón puede salir de la carpeta), con la ruta real resuelta, así que un enlace simbólico que salga de la carpeta no se aprueba. En `git worktree` solo se aceptan palabras `[A-Za-z0-9._/=-]`: nada de comillas, `~`, comodines, `$` ni encadenados.
3. **Semáforo entre agentes.** Lock atómico en `/tmp/claude-lock-<hash-repo>-<grupo>.lock` (atómico entre sesiones que comparten `~/.claude`). Grupo `quality-and-db`: `check.sh`, `verify`, `db:migrate:check`, `db:generate`, `prisma generate`, `scratch-db.sh`. Grupo `deps`: `pnpm/npm install`. El segundo espera en cola (sondeo cada 500 ms, 8 min máx.; luego se ejecuta sin lock y avisa). El lock se libera al terminar, falle o se cancele; uno de más de 20 min se considera abandonado.

## Uso

- **Panel «Timings» a la derecha** (se abre solo al empezar si el terminal es ancho; `/timings` lo abre siempre; `ctrl+x` cambia de panel). Un árbol: cada agente con sus categorías de tiempo sangradas debajo y, colgando con `├─▶`, los subagentes que lanzó; `●` running, `✓` done, `✗` failed; modelo y esfuerzo con un color por familia; tiempo, % del padre y barra en columnas alineadas:

  ```
  ⏱ 4m active · 1h 10m wall                    time     %
  🤖 main  sonnet 5.5 · medium                  4:00
  │   ✍️ writing                                2:10   54%  ████░░░░
  │   🧠 thinking                               1:05   27%  ██░░░░░░
  │   🔧 other  claude ×3                       0:12    5%  ░░░░░░░░
  │   · 2 more  🌿 git, 🐙 github (gh)          0:01    0%
  │   ⚙️ overhead  engine between steps         0:22    9%  █░░░░░░░
  │
  └─▶ ✓ 🤖 general-purpose · Build X  haiku 5.5  0:10    4%  ░░░░░░░░
          🔧 other  sleep ×2                    0:05   50%  ████░░░░
  ```

  El tiempo de un agente es el de sus turnos (cuando está trabajando), no el reloj, así que sus líneas suman su tiempo: modelo (`🧠 thinking`, `✍️ writing`, `⏳ waiting for API`), herramientas agrupadas por categoría, `· N more` para lo que redondea a 0 % y `⚙️ overhead` para el engine entre pasos (hooks, permisos, preparar la petición). La espera a la herramienta `Agent` no cuenta como categoría: ya está en el subagente hijo.
  Nombre de un subagente: su `name`, si no su descripción, si no el tipo y las primeras palabras de su prompt.
- Barra de estado bajo el prompt: `⏱ 4m | 🧠 1m 05s | 🤖 10s (1) | 🚦 1m 45s | 🧪 50s | 🌿 25s`
- `/timings reset`: tiempos a cero (los subagentes siguen en el árbol).

La auto-aprobación y el semáforo funcionan por debajo y no salen en el panel; el semáforo avisa con un toast cuando un agente espera en cola.

Opciones en `/plugin configure` (o `pluginConfigs` en settings): `statusLine`, `openPane`, `autoApprove`, `autoApproveDirs`, `worktreeDirs`, `lock`, `lockDir`, `lockTimeoutMinutes`.

## Límites conocidos

- El tiempo de herramienta se mide desde que el permiso está concedido hasta que termina (`tool.run`), así que no incluye lo que tardas en aprobar.
- Las llamadas en paralelo se suman: el total por categoría puede superar el reloj.
- Un `Bash` con `run_in_background` no toma lock (la llamada vuelve al instante).
- Los contadores viven en memoria: una recarga del mod los pone a cero, y cuentan desde que se carga.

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
