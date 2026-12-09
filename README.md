# workflow-telemetry

Mod de Claude Code que junta tres cosas para flujos con varios agentes en paralelo y sin CI externa:

1. **Telemetría de tiempos.** Agente principal y cada subagente por separado: `🧠 Thinking`, lo que tarda Claude en sus servidores (leer la conversación, razonar, escribir la respuesta o un comando), `📝 Writing`, todo lo que cambia ficheros en tu ordenador (generar y guardar un `Edit`/`Write`, y los `Bash` que crean, cambian, mueven o borran ficheros: `cat > f`, `sed -i`, `rm`, `cp`, `mkdir`…, salvo los que tienen su propia línea, como git o Python)., herramientas por nombre y `Bash` clasificado por intención (quality-gate, git, gh, lint/types, tests, db, deps/build, otros), quitando envoltorios como `pnpm exec`, `npx`, `uv run`, `corepack` o `bash scripts/x.sh`. Lo que tarda el modelo en generar los argumentos de un `Edit`/`Write`/`MultiEdit`/`NotebookEdit` o de un `Bash` que escribe se suma a la línea de esa misma herramienta (`Edit 8 1:05 avg 8.1s`: generar más guardar), atribuido a su llamada por su `tool_use_id`, también con varias en la misma respuesta; así lo ven `avg`, `max`, Calls y Slowest. Si la llamada no llega a ejecutarse (denegada o cancelada), su tiempo sigue en 📝 Writing como `Generating content`, la única vez que sale esa línea. Los totales por categoría y del agente no cambian: solo se reparte dentro de Writing. En Python no: `Generating script` sigue aparte de `inline script` o `seed.py`.
2. **Auto-aprobación segura.** Convierte en `allow` las preguntas de permiso (nunca un `deny`) para leer/editar dentro de `tooling/` del repo (o de un worktree en `.claude/worktrees/*`), `git worktree list` y `git worktree remove [--force] <ruta>` con la ruta dentro de `.claude/worktrees/`. Solo `Read`/`Edit`/`Write`/`MultiEdit`/`NotebookEdit` (no `Glob`/`Grep`, cuyo patrón puede salir de la carpeta), con la ruta real resuelta, así que un enlace simbólico que salga de la carpeta no se aprueba. En `git worktree` solo se aceptan palabras `[A-Za-z0-9._/=-]`: nada de comillas, `~`, comodines, `$` ni encadenados.
3. **Semáforo entre agentes.** Lock atómico en `/tmp/claude-lock-<hash-repo>-<grupo>.lock` (atómico entre sesiones que comparten `~/.claude`). Por defecto solo el grupo `deps` (`pnpm`/`npm`/`yarn`/`bun` `install`, `i`, `ci`, `add`); cada proyecto añade los suyos en su fichero (abajo). El segundo espera en cola (sondeo cada 500 ms, 8 min máx.; luego se ejecuta sin lock y avisa). El lock se libera al terminar, falle o se cancele; uno de más de 20 min se considera abandonado.

## Uso

- **Panel «Timings» a la derecha** (se abre solo al empezar si el terminal es ancho; `/timings` lo abre siempre; `ctrl+x` cambia de panel). Un árbol: cada agente con sus categorías de tiempo sangradas debajo y, colgando con `├─▶`, los subagentes que lanzó; un punto de color con su estado; modelo y esfuerzo con un color por familia; tiempo, y en las categorías % del agente y barra, en columnas alineadas:

  ```
  ▾ ● 🤖 main                        Calls    4:00  Son-5.5-Med
  │   🧠 Thinking                   42·25✦    1:50   46%  ████░░░░
  │   📝 Writing                         8    1:25   35%  ███░░░░░
  │   🔧 Other                           3    0:12    5%  ░░░░░░░░
  │   🌿 Git                             2    0:01    0%
  │   🔩 Overhead                               0:32   13%  █░░░░░░░
  │
  └─▶ ▾ ● 🤖 Build X                     0:10  Hak-5.5
          🔧 Other                       2    0:05   50%  ████░░░░
  ```

  El tiempo de un agente es el de sus turnos (cuando está trabajando), no el reloj, así que sus líneas suman su tiempo: Claude (`🧠 Thinking`), escribir ficheros (`📝 Writing`), herramientas agrupadas por categoría (todas, cada una en su línea aunque salga con 0 %; si no caben, el panel hace scroll) y `🔩 Overhead` para el engine entre pasos (hooks, permisos, preparar la petición). Mientras un agente espera a un subagente su cronómetro se pausa (punto amarillo): ese tiempo es del hijo. El punto de cada agente da su estado por color: verde trabajando, amarillo esperando a un subagente, azul esperando a que contestes (con cuánto lleva esperando al lado, sin contar en su tiempo), gris terminado, rojo falló. Agentes sin % ni barra: no son una parte del tiempo del padre.
  Nombre de un subagente: su `name`, si no su descripción, si no el tipo y las primeras palabras de su prompt.
  Bajo las categorías de cada agente, sin etiqueta, sus tokens: `≡` el contexto actual (la entrada de su última petición; tras compactar, el tamaño compactado) y `↓` su salida total, en el color de su modelo. Tras una recarga del mod, los subagentes recuperan sus totales del engine; main vuelve a contar desde su siguiente petición.
  Cada categoría lleva, justo antes del tiempo, el número de sus llamadas a herramientas, en una columna que titula `Calls` en la fila de main (solo ahí: repetido en cada subagente le quitaría sitio a su nombre; y mientras main te espera o espera un lock, cede el sitio al aviso). En 🧠 Thinking, `42·25✦`: las peticiones al modelo que dieron respuesta (llegó su `stop` o su resultado; una cortada antes no cuenta) y, atenuadas con `✦`, cuántas trajeron razonamiento (la leyenda añade `✦ reasoned` cuando se ve alguna); tras una recarga empiezan de cero (el engine no dice cuáles razonaron). 🔩 Overhead no lleva número. En un panel estrecho, si al nombre no le queda sitio se quitan primero la barra y luego las llamadas (y su título): ninguna fila pasa a dos líneas. Al pulsar su línea se despliega (por defecto están plegadas): debajo, atenuadas, todas sus partes, de más a menos tiempo (el comando o la herramienta, sus llamadas y tiempo; en Thinking sus fases: Waiting for API, Reasoning, Text, Tool args; en Python, aparte, `Generating script`, lo que tardó el modelo en escribir el script); en Thinking, primero `42 requests · 25 reasoned · avg 11s` (la media es su tiempo entre sus peticiones: lo que tarda el modelo, sin las herramientas).
  Arriba, unas pestañas: `Tree │ Calls │ Slowest │ Groups` (en un panel estrecho, `Tree│Calls│Slow│Grp`; más estrecho aún, sin separadores y por último sin los atajos pintados, para no desbordar nunca). La activa va en negrita y subrayada; un `/clear` vuelve a Tree. Atajos, con el panel enfocado (`ctrl+x` o un clic): `1` Tree, `2` Calls, `3` Slowest, `4` Groups, y en Calls, Slowest y Groups `,` y `.` para el agente anterior y el siguiente; el motor los pinta delante de cada botón (`1: Tree`). Cada pestaña se calcula solo al dibujarla, y con el panel cerrado ninguna.
  - **Tree**: el árbol de arriba.

  Calls, Slowest y Groups comparten, bajo las pestañas, un selector de agente `◀ All ▶`: cada flecha (o `,` y `.`) pasa a main y a cada subagente (los terminados también), en el orden en que empezaron, que no cambia mientras trabajan, con su posición (`◀ builder (2/5) ▶`); en un marco como el de la leyenda del árbol, a lo ancho del panel, con ◀ pegado a la izquierda y ▶ a la derecha (no se mueven bajo el ratón) y el nombre recortado con `…` si no cabe. Es uno solo para las tres: si eliges un agente en Groups y pasas a Calls, sigue elegido. Ocupa 3 filas (las suyas y el marco); con poco alto (menos de 10 filas en el panel), 1 sola fila sin marco, igual de ancha y con las flechas en los extremos. Con solo main no aparece: All y main enseñarían lo mismo. Se recuerda como la pestaña; si el agente ya no existe (tras un /clear), vuelve a All. Con uno elegido, Calls y Slowest no enseñan la columna del agente (sería la misma en todas las filas) y la etiqueta gana ese sitio.
  - **Calls**: las últimas llamadas de todos los agentes (o del elegido), la más reciente arriba: hora `HH:MM`, agente (en el color de su modelo), emoji de la categoría, qué fue (el comando recortado, la ruta relativa al repo o la herramienta) y su duración de pared sin la espera en la cola del semáforo. Se ven las que caben en el alto del panel. En un `Edit`/`Write` o un `Bash` que escribe, la hora es la de empezar a generarlo y la duración incluye esa generación, así hora y duración cuadran.
  - **Slowest**: las 20 llamadas más lentas de la sesión (o del agente elegido), de mayor a menor: primero lo que tardó (en negrita, pegado a la izquierda) y luego la hora `HH:MM` (para buscarla en la conversación), agente, emoji y qué fue.
  - **Groups**: cada categoría sumada de todos los agentes, de más a menos tiempo; con uno elegido, solo sus partes, su tiempo y su salida en tokens. Una cabecera con sus llamadas (Thinking, `N·M✦`), tiempo, % (todas suman el 100 %, sin las pausas; Overhead sin número) y la barra si cabe; debajo, sangradas y atenuadas, todas sus partes (la misma de varios agentes, una sola) con llamadas, tiempo, `avg` (lo que tarda de media una llamada, de pared: 3 Read en paralelo de 3 s dan `avg 3.0s`) y `max` (la llamada más lenta), ambos sin la cola del semáforo. Las llamadas y el tiempo de la cabecera van justo encima de los de sus partes: a la derecha del tiempo, % y barra en la cabecera y `avg`/`max` en las partes ocupan el mismo ancho. De una hora en adelante los tiempos de las partes, `avg` y `max` van sin segundos (`1h02`); al pie `↓` la salida en tokens. Sin regla de `More`: si no cabe en alto, el panel hace scroll. Si no cabe a lo ancho, se quitan primero `max`, luego `avg` y luego el %. Para `avg` y `max` se guardan dos números por parte distinta, acotados como los propios contadores.

  Se guardan las últimas 200 llamadas de la sesión en un buffer circular y las 20 más lentas en una lista ordenada; y de cada agente, sus últimas 50 y sus 20 más lentas. Así un agente poco activo no sale vacío al filtrar aunque los demás hayan llenado el buffer común, y 50 bastan para llenar el panel. Las listas comparten las mismas llamadas (referencias), así que en memoria hay como mucho 200 + 70 por agente; un agente que termina se queda con sus 20 recientes (y sus 20 más lentas), y un /clear lo vacía todo. Registrar una llamada son dos push y, como mucho, dos inserciones en 20. Las etiquetas se ven tal cual, igual que en la conversación, y solo viven en memoria (como mucho 120 caracteres).
  Cada fila de agente se pliega y despliega al pulsarla (clic, o Enter con el panel enfocado y la fila seleccionada): plegado (`▸`) deja solo su línea, sin sus categorías ni sus subagentes. Con alguna categoría de un agente desplegada, en su primera categoría sale un `−` atenuado, debajo de su punto de estado: al pulsarlo se pliegan de una vez todas las categorías de ese agente, y las de los demás siguen como estaban. Sin ninguna abierta, en su sitio va un espacio, así que nada se mueve al aparecer o desaparecer. Por defecto todo está desplegado (`▾`); lo plegado, las categorías desplegadas y la pestaña se mantienen hasta un `/clear`.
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
- Para clasificar un comando y buscar su lock se leen sus primeros 8.000 caracteres (con miles de tuberías, leerlo entero se notaría): lo que decide la categoría o el lock va casi siempre al principio; lo que empiece después del corte no cuenta.
- `categories`: categoría → patrones. Ids: `gate`, `tests`, `db`, `types`, `lint`, `format`, `deps`, `gh`, `git`, `python`, `writing`, `read`, `other`. Un patrón del proyecto gana a la clasificación por nombre de ese segmento; entre segmentos gana el que más cuesta: el orden de esa lista (gate, tests, db, types, lint, format, deps, gh, git, python y después writing, read, other); con la misma categoría, lo barato (`mkdir`, `echo`, `cat`, `uptime`…) pierde y, si siguen empatados, el primero. Una redirección (`> f`, `>> log`) solo hace escribir a lo barato (`echo x > f`, `uptime > log`, `grep x f > out`); un comando caro que vuelca su salida sigue siendo lo que es, y `writing` solo gana si lo único que hace la cadena es escribir (o escribe de verdad: `cp`, `tar x`, `curl -o`). El detalle (`check.sh --fast`, `pnpm db:migrate`) son las palabras del comando que cubrió el patrón más largo.
- Se lee de la raíz del repo principal (también desde un worktree) al empezar la sesión; después, como mucho cada 3 s se mira su `stat` y solo se relee si cambió.
- Un fichero inválido (JSON roto o tipos que no son listas de textos) se ignora entero y se avisa con un toast, una vez por versión del fichero. Las claves desconocidas (arriba o una categoría que no existe) se avisan igual y se ignoran; el resto se usa.

Reglas de los patrones:

- Un patrón es el **principio** de un comando, palabra a palabra: `prisma generate` reconoce `prisma generate --schema x`. `*` vale cualquier texto dentro de una palabra: `db:*`.
- Se compara con cada segmento de la línea (`a && b`, `a | b`, `a; b`, saltos de línea; no dentro de comillas ni comentarios), ya sin envoltorios: palabras de la shell (`if`, `then`, `while !`, `do`…), variables de entorno, `env` (también `/usr/bin/env`, con sus opciones `-i`, `-0`, `-u NOMBRE`, `--unset=…`, `-C CARPETA`, `--chdir=…`, `--`; con `-S "…"`/`--split-string=…` cuenta el comando de dentro, y si la comilla no cierra no se desenvuelve), `time` (también `/usr/bin/time`, con sus opciones `-f FMT`, `-o FICHERO`, `-a`, `-p`, `-v`, `--format=…`, `--`), `command`, `npx`, `pnpm exec`, `corepack`, `uv run`, `bash`/`sh`/`zsh x`.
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
