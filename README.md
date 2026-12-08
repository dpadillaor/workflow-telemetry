# workflow-telemetry

Mod de Claude Code que junta tres cosas para flujos con varios agentes en paralelo y sin CI externa:

1. **Telemetría de tiempos.** Agente principal y cada subagente por separado: `🧠 Thinking`, lo que tarda Claude en sus servidores (leer la conversación, razonar, escribir la respuesta o un comando), `📝 Writing`, todo lo que cambia ficheros en tu ordenador (generar y guardar un `Edit`/`Write`, y los `Bash` que crean, cambian, mueven o borran ficheros: `cat > f`, `sed -i`, `rm`, `cp`, `mkdir`…, salvo los que tienen su propia línea, como git o Python), herramientas por nombre y `Bash` clasificado por intención (quality-gate, git, gh, lint/types, tests, db, deps/build, otros), quitando envoltorios como `pnpm exec`, `npx`, `uv run`, `corepack` o `bash scripts/x.sh`.
2. **Auto-aprobación segura.** Convierte en `allow` las preguntas de permiso (nunca un `deny`) para leer/editar dentro de `tooling/` del repo (o de un worktree en `.claude/worktrees/*`), `git worktree list` y `git worktree remove [--force] <ruta>` con la ruta dentro de `.claude/worktrees/`. Solo `Read`/`Edit`/`Write`/`MultiEdit`/`NotebookEdit` (no `Glob`/`Grep`, cuyo patrón puede salir de la carpeta), con la ruta real resuelta, así que un enlace simbólico que salga de la carpeta no se aprueba. En `git worktree` solo se aceptan palabras `[A-Za-z0-9._/=-]`: nada de comillas, `~`, comodines, `$` ni encadenados.
3. **Semáforo entre agentes.** Lock atómico en `/tmp/claude-lock-<hash-repo>-<grupo>.lock` (atómico entre sesiones que comparten `~/.claude`). Por defecto solo el grupo `deps` (`pnpm`/`npm`/`yarn`/`bun` `install`, `i`, `ci`, `add`); cada proyecto añade los suyos en su fichero (abajo). El segundo espera en cola (sondeo cada 500 ms, 8 min máx.; luego se ejecuta sin lock y avisa). El lock se libera al terminar, falle o se cancele; uno de más de 20 min se considera abandonado.

## Uso

- **Panel «Timings» a la derecha** (se abre solo al empezar si el terminal es ancho; `/timings` lo abre siempre; `ctrl+x` cambia de panel). Un árbol: cada agente con sus categorías de tiempo sangradas debajo y, colgando con `├─▶`, los subagentes que lanzó; un punto de color con su estado; modelo y esfuerzo con un color por familia; tiempo, y en las categorías % del agente y barra, en columnas alineadas:

  ```
  ▾ ● 🤖 main                        4:00  Son-5.5-Med
  │   🧠 Thinking                               1:50   46%  ████░░░░
  │   📝 Writing  Edit ×6, Write ×2             1:25   35%  ███░░░░░
  │   🔧 Other  claude ×3                       0:12    5%  ░░░░░░░░
  │   · More (2)  🌿 Git, 🐙 GitHub (gh)          0:01    0%
  │   🔩 Overhead  engine between steps         0:32   13%  █░░░░░░░
  │
  └─▶ ▾ ● 🤖 Build X  general-purpose    0:10  Hak-5.5
          🔧 Other  sleep ×2                    0:05   50%  ████░░░░
  ```

  El tiempo de un agente es el de sus turnos (cuando está trabajando), no el reloj, así que sus líneas suman su tiempo: Claude (`🧠 Thinking`), escribir ficheros (`📝 Writing`), herramientas agrupadas por categoría, `· More (N)` para lo que redondea a 0 % y `🔩 Overhead` para el engine entre pasos (hooks, permisos, preparar la petición). Mientras un agente espera a un subagente su cronómetro se pausa (punto amarillo): ese tiempo es del hijo. El punto de cada agente da su estado por color: verde trabajando, amarillo esperando a un subagente, azul esperando a que contestes (con cuánto lleva esperando al lado, sin contar en su tiempo), gris terminado, rojo falló. Agentes sin % ni barra: no son una parte del tiempo del padre.
  Nombre de un subagente: su `name`, si no su descripción, si no el tipo y las primeras palabras de su prompt.
  Bajo las categorías de cada agente, sin etiqueta, sus tokens: `≡` el contexto actual (la entrada de su última petición; tras compactar, el tamaño compactado) y `↓` su salida total, en el color de su modelo. Tras una recarga del mod, los subagentes recuperan sus totales del engine; main vuelve a contar desde su siguiente petición.
  Cada fila de agente se pliega y despliega al pulsarla (clic, o Enter con el panel enfocado y la fila seleccionada): plegado (`▸`) deja solo su línea, sin sus categorías ni sus subagentes. Por defecto todo está desplegado (`▾`); lo plegado se mantiene hasta un `/clear`.
- Los tiempos solo vuelven a cero con `/clear` (o al recargar el mod).

La auto-aprobación y el semáforo funcionan por debajo y no salen en el panel; el semáforo avisa con un toast cuando un agente espera en cola.

Opciones en `/plugin configure` (o `pluginConfigs` en settings): `openPane`, `autoApprove`, `autoApproveDirs`, `worktreeDirs`, `lock`, `lockDir`, `lockTimeoutMinutes`.

## Configuración por proyecto

Lo propio de un repo (su quality gate, sus scripts de base de datos, qué comandos no deben correr a la vez) va en `<raíz del repo>/.claude/workflow-telemetry.json`. Lo que pone se **suma** a lo de por defecto; no lo sustituye.

```json
{
  "locks": { "quality-and-db": ["scripts/check.sh", "pnpm verify", "pnpm db:*", "prisma generate"] },
  "categories": { "gate": ["scripts/check.sh", "pnpm verify"], "db": ["scripts/scratch-db.sh", "pnpm db:*"] }
}
```

- `locks`: nombre libre del grupo (letras, cifras, `-`, `_`, `.`) → patrones. Un comando toma el lock del primer grupo que lo reconoce: primero los del fichero, en su orden; luego `deps`.
- `categories`: categoría → patrones. Ids: `gate`, `tests`, `db`, `types`, `lint`, `format`, `deps`, `gh`, `git`, `python`, `writing`, `read`, `other`. Un patrón del proyecto gana a la clasificación por nombre de ese segmento; entre segmentos manda la prioridad de siempre. El detalle (`check.sh --fast`, `pnpm db:migrate`) son las palabras del comando que cubrió el patrón más largo.
- Se lee de la raíz del repo principal (también desde un worktree) al empezar la sesión; después, como mucho cada 3 s se mira su `stat` y solo se relee si cambió.
- Un fichero inválido (JSON roto o tipos que no son listas de textos) se ignora entero y se avisa con un toast, una vez por versión del fichero. Las claves desconocidas (arriba o una categoría que no existe) se avisan igual y se ignoran; el resto se usa.

Reglas de los patrones:

- Un patrón es el **principio** de un comando, palabra a palabra: `prisma generate` reconoce `prisma generate --schema x`. `*` vale cualquier texto dentro de una palabra: `db:*`.
- Se compara con cada segmento de la línea (`a && b`, `a | b`, `a; b`, saltos de línea; no dentro de comillas ni comentarios), ya sin envoltorios: variables de entorno, `env`, `time`, `npx`, `pnpm exec`, `corepack`, `uv run`, `bash`/`sh`/`zsh x`.
- Si empieza por `pnpm`, `npm`, `yarn` o `bun`, da igual cuál y si lleva `run`, y solo reconoce un script de paquete: `pnpm verify` reconoce `pnpm run verify`, `npm run verify`, `yarn verify`, `pnpm -s verify`, pero no `rg verify` ni `echo verify`.
- Si no, también reconoce el comando lanzado por un gestor: `prisma generate` reconoce `pnpm prisma generate` y `npx prisma generate`, no `echo prisma generate`.
- Si su primera palabra lleva `/` es una ruta: `scripts/check.sh` reconoce `scripts/check.sh`, `./scripts/check.sh`, `bash scripts/check.sh` y una ruta absoluta que acabe en `/scripts/check.sh`; no `cat scripts/check.sh`. Sin `/` se compara el nombre sin carpeta: `check.sh` reconoce `./scripts/check.sh`.

Por defecto, sin fichero: `gate` reconoce `make check`, `make verify`, `just check`, `pre-commit run`, `lefthook run`; `tests`, además de vitest/jest/pytest…, `make test`; `db`, `prisma`, `drizzle-kit`, `alembic`, `knex`, `sequelize`, `psql`.

## Límites conocidos

- Lo que tardas en contestar un diálogo de permiso o una pregunta, y la espera en la cola del semáforo, no cuentan: el cronómetro del agente se para. El diálogo no dice qué llamada es, así que se empareja por nombre de herramienta.
- Las herramientas que corren a la vez se reparten el tiempo de pared, así que las líneas de un agente nunca pasan de su tiempo.
- Un `awk` cuyo programa lleve `>` (también una comparación, `$1 > 5`) cuenta como escritura, no como lectura.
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
