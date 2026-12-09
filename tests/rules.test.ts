import { expect, test } from 'claude-code/testing'

import { fileToolAllowed, worktreeAllowed } from '../hooks/approvals/rules'
import { hash } from '../hooks/lock/lock'
import { classifySpec as classifyBash, lockGroupSpec as lockGroupOf } from './spec-studio'

const ROOT = '/home/u/repos/app'
// Los casos usan el fichero de proyecto de spec-studio (tests/spec-studio.ts): sus nombres no son de por defecto.
const RULES = { autoDirs: ['tooling'], worktreeDirs: ['.claude/worktrees'] }

test('Bash se clasifica por intención, sin envoltorios', async () => {
  const cases: [string, string, string][] = [
    ['scripts/check.sh --fast main', 'gate', 'check.sh --fast'],
    ['bash scripts/check.sh', 'gate', 'check.sh'],
    ['corepack pnpm verify', 'gate', 'pnpm verify'],
    ['git worktree add ../x', 'git', 'git worktree'],
    ['scripts/git-cleanup.sh --yes', 'git', 'git-cleanup.sh'],
    ['gh pr create --fill', 'gh', 'gh pr'],
    ['pnpm exec oxlint src', 'lint', 'oxlint'],
    ['pnpm -s tsc -p .', 'types', 'pnpm tsc'],
    ['/x/node_modules/.bin/tsc -p tc', 'types', 'tsc'],
    ['pnpm typecheck', 'types', 'pnpm typecheck'],
    ['npx prettier --check .', 'format', 'prettier'],
    ['pnpm format', 'format', 'pnpm format'],
    ['ruff format src', 'format', 'ruff'],
    ['ruff check src', 'lint', 'ruff'],
    ['cargo fmt', 'format', 'cargo'],
    ['pnpm spec:check', 'lint', 'pnpm spec:check'],
    ['cd packages/x && pnpm vitest run a.test.ts', 'tests', 'pnpm vitest'],
    ['uv run pytest -q', 'tests', 'pytest'],
    ['cargo test', 'tests', 'cargo test'],
    ['pnpm db:migrate:check', 'db', 'pnpm db:migrate:check'],
    ['npx prisma generate', 'db', 'prisma generate'],
    ['scripts/scratch-db.sh feat', 'db', 'scratch-db.sh'],
    ['pnpm install', 'deps', 'pnpm install'],
    ['docker compose up -d', 'deps', 'docker'],
    ['pnpm mytool run', 'other', 'pnpm mytool'],
    ['curl -s localhost:3000 | jq .', 'other', 'curl'],
    ['FOO=1 git status', 'git', 'git status'],
    ["python3 - <<'EOF'\nimport json\ns = open('a').read()\ngit status\nEOF", 'python', 'inline script'],
    ['cd /x && python3 tools/gen.py --out a', 'python', 'gen.py'],
    ['python -c "print(1)"', 'python', 'inline script'],
    ['python3 -m pytest -q', 'tests', 'python3 pytest'],
    ["python3 - <<'EOF'\nprint(1)\nEOF\nclaude plugin test .", 'python', 'inline script'],
  ]
  for (const [cmd, category, sub] of cases) {
    expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
  }
})

test('los grupos del semáforo', async () => {
  expect(lockGroupOf('scripts/check.sh --fast')).toBe('quality-and-db')
  expect(lockGroupOf('pnpm verify')).toBe('quality-and-db')
  expect(lockGroupOf('pnpm db:generate')).toBe('quality-and-db')
  expect(lockGroupOf('npx prisma generate')).toBe('quality-and-db')
  expect(lockGroupOf('scripts/scratch-db.sh x --migrate y')).toBe('quality-and-db')
  expect(lockGroupOf('pnpm install --frozen-lockfile')).toBe('deps')
  expect(lockGroupOf('npm ci')).toBe('deps')
  expect(lockGroupOf('pnpm vitest run')).toBeUndefined()
  expect(lockGroupOf('git status')).toBeUndefined()
  expect(hash(ROOT)).toBe(hash(ROOT))
  expect(hash(ROOT)).not.toBe(hash(`${ROOT}2`))
})

test('auto-aprobación de ficheros: solo dentro de tooling/', async () => {
  expect(fileToolAllowed('Edit', { file_path: `${ROOT}/tooling/eslint/x.js` }, ROOT, RULES)).toBeDefined()
  expect(fileToolAllowed('Read', { file_path: `${ROOT}/.claude/worktrees/w1/tooling/a.ts` }, ROOT, RULES)).toBeDefined()
  expect(fileToolAllowed('Edit', { file_path: `${ROOT}/tooling/../src/x.ts` }, ROOT, RULES)).toBeUndefined()
  expect(fileToolAllowed('Edit', { file_path: `${ROOT}/toolingX/a` }, ROOT, RULES)).toBeUndefined()
  expect(fileToolAllowed('Edit', { file_path: '/etc/tooling/a' }, ROOT, RULES)).toBeUndefined()
  expect(fileToolAllowed('Bash', { command: 'cat tooling/a' }, ROOT, RULES)).toBeUndefined()
  expect(fileToolAllowed('Grep', { path: `${ROOT}/tooling`, pattern: 'x' }, ROOT, RULES)).toBeUndefined()
  expect(fileToolAllowed('Glob', { path: `${ROOT}/tooling`, pattern: '../**' }, ROOT, RULES)).toBeUndefined()
})

test('auto-aprobación de git worktree: list y remove dentro de .claude/worktrees', async () => {
  const wt = `${ROOT}/.claude/worktrees`
  expect(worktreeAllowed('git worktree list', ROOT, RULES)).toBe('git worktree list')
  expect(worktreeAllowed('git worktree list --porcelain', ROOT, RULES)).toBe('git worktree list')
  expect(worktreeAllowed(`git worktree remove ${wt}/feat-1`, ROOT, RULES)).toBe('git worktree remove')
  expect(worktreeAllowed('git worktree remove --force .claude/worktrees/feat-1', ROOT, RULES)).toBe('git worktree remove')
  expect(worktreeAllowed(`git -C ${ROOT} worktree remove -f .claude/worktrees/x`, `${wt}/y`, RULES)).toBe('git worktree remove')
  expect(worktreeAllowed(`git worktree remove ${wt}`, ROOT, RULES)).toBeUndefined()
  expect(worktreeAllowed(`git worktree remove ${wt}/../../src`, ROOT, RULES)).toBeUndefined()
  expect(worktreeAllowed('git worktree remove /tmp/other', ROOT, RULES)).toBeUndefined()
  expect(worktreeAllowed(`git worktree remove ${wt}/a && rm -rf /`, ROOT, RULES)).toBeUndefined()
  expect(worktreeAllowed('git worktree add .claude/worktrees/x', ROOT, RULES)).toBeUndefined()
  // Lo que la shell expandiría distinto de como lo leemos, nunca.
  expect(worktreeAllowed('git worktree remove ".claude/worktrees/x"', ROOT, RULES)).toBeUndefined()
  expect(worktreeAllowed('git worktree remove ~/.claude/worktrees/x', ROOT, RULES)).toBeUndefined()
  expect(worktreeAllowed('git worktree remove .claude/worktrees/*', ROOT, RULES)).toBeUndefined()
  expect(worktreeAllowed('git -C "$HOME" worktree remove .claude/worktrees/x', ROOT, RULES)).toBeUndefined()
  expect(worktreeAllowed('git worktree remove .claude/worktrees/x\nrm -rf /', ROOT, RULES)).toBeUndefined()
})

test('el semáforo solo mira el verbo tras un gestor de paquetes', async () => {
  expect(lockGroupOf('rg verify src/')).toBeUndefined()
  expect(lockGroupOf('echo db:migrate')).toBeUndefined()
  expect(lockGroupOf('grep db:reset x')).toBeUndefined()
  expect(lockGroupOf('echo prisma generate')).toBeUndefined()
  expect(lockGroupOf('git commit -m "pnpm verify; pnpm install"')).toBeUndefined()
  expect(lockGroupOf('pnpm -s verify')).toBe('quality-and-db')
  expect(lockGroupOf('cd x && yarn db:reset')).toBe('quality-and-db')
  expect(lockGroupOf('pnpm prisma generate')).toBe('quality-and-db')
})

test('Bash: el builtin test, las comillas y las opciones de python', async () => {
  const cases: [string, string, string][] = [
    ['test -f x || pnpm install', 'deps', 'pnpm install'],
    ['[ -d node_modules ] || npm ci', 'deps', 'npm ci'],
    ['pnpm test', 'tests', 'pnpm test'],
    ['git commit -m "wip; pnpm test"', 'git', 'git commit'],
    ["git commit -m 'a && pnpm vitest | x'", 'git', 'git commit'],
    ['echo "a \\" ; pnpm test"', 'other', 'echo'],
    ['echo "a" ; pnpm test', 'tests', 'pnpm test'],
    ['python3 -I script.py', 'python', 'script.py'],
    ['python3 -u x.py', 'python', 'x.py'],
    ['python3 -W ignore -X dev tools/run.py --flag', 'python', 'run.py'],
    ['python3 -Ic "print(1)"', 'python', 'inline script'],
    ['python3 -u -', 'python', 'inline script'],
    ["python3 -u <<'EOF'\nprint(1)\nEOF", 'python', 'inline script'],
  ]
  for (const [cmd, category, sub] of cases) {
    expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
  }
})

test('un apóstrofo en un comentario o sin cerrar no rompe el partido en segmentos', async () => {
  const cases: [string, string, string][] = [
    ["# Let's run the gate\n./scripts/check.sh --fast", 'gate', 'check.sh --fast'],
    ["cd x # it's fine\npnpm test", 'tests', 'pnpm test'],
    ["echo it's && pnpm verify", 'gate', 'pnpm verify'],
    ['echo a#b; pnpm test', 'tests', 'pnpm test'],
  ]
  for (const [cmd, category, sub] of cases) {
    expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
  }
  expect(lockGroupOf("# Let's run the gate\n./scripts/check.sh --fast")).toBe('quality-and-db')
  expect(lockGroupOf("echo it's && pnpm verify")).toBe('quality-and-db')
  expect(lockGroupOf("cd x # it's fine\npnpm install")).toBe('deps')
})

test('los comandos que solo leen o buscan van a Read/search', async () => {
  const cases: [string, string, string][] = [
    ['cat a.ts', 'read', 'cat'],
    ['rg -n foo src | head -20', 'read', 'rg'],
    ["sed -n '1,5p' f", 'read', 'sed'],
    ["sed -i 's/a/b/' f", 'writing', 'sed'],
    ["sed -n -i 's/a/b/p' f", 'writing', 'sed'],
    ["awk '{print $1}' f", 'read', 'awk'],
    ["awk '{print $1}' f > out.txt", 'writing', 'awk'],
    ['grep -r x . 2>/dev/null', 'read', 'grep'],
    ['find . -name "*.tmp" -delete', 'writing', 'find'],
    ['grep x && pnpm test', 'tests', 'pnpm test'],
    ["cat <<'EOF' > f\nhola\nEOF", 'writing', 'cat'],
    ['cat a >> b', 'writing', 'cat'],
  ]
  for (const [cmd, category, sub] of cases) {
    expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
  }
  expect(lockGroupOf('cat scripts/check.sh')).toBeUndefined()
})

test('lectura solo si todo el comando lee: tuberías y opciones que escriben van a other', async () => {
  const cases: [string, string, string][] = [
    ['cat f | tee out', 'writing', 'tee'],
    ['grep -l x src | xargs rm', 'writing', 'rm'],
    ['ls -la | sort | uniq > out', 'writing', 'uniq'], // sort es un filtro que lee; uniq escribe en out
    ['rg foo src | head -5', 'read', 'rg'],
    ['cd src && ls', 'read', 'ls'],
    ['grep x && pnpm test', 'tests', 'pnpm test'],
    ['grep x f > /dev/null && pnpm db:migrate', 'db', 'pnpm db:migrate'],
    ['ls &> f', 'writing', 'ls'],
    ['ls &>> f', 'writing', 'ls'],
    ['ls 2>&1', 'read', 'ls'],
    ["awk -i inplace '{print}' f", 'writing', 'awk'],
    ["awk '{print > \"out\"}' f", 'writing', 'awk'],
    ["awk '{system(\"rm \" $1)}' f", 'other', 'awk'],
    ["awk '{print | \"sort\"}' f", 'other', 'awk'],
    ["sed -n 'w out' f", 'writing', 'sed'],
    ["sed -n 's/a/b/w out' f", 'writing', 'sed'],
    ["sed -n '/where/p' f", 'read', 'sed'],
    ['find . -name x -fprint out', 'writing', 'find'],
    ['find . -fls out', 'writing', 'find'],
    ['find . -name "*.ts"', 'read', 'find'],
  ]
  for (const [cmd, category, sub] of cases) {
    expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
  }
  expect(lockGroupOf('grep x f > /dev/null && pnpm db:migrate')).toBe('quality-and-db')
})

test('los filtros (sort, uniq, cut, jq, tr…) no rompen la lectura', async () => {
  const cases: [string, string, string][] = [
    ['grep x f | sort | uniq -c', 'read', 'grep'],
    ['rg -o "id: \\d+" src | cut -d: -f2 | sort -n | head', 'read', 'rg'],
    ['cat a.json | jq .name | tr a-z A-Z', 'read', 'cat'],
    ['sort -o out f', 'writing', 'sort'],
    ['uniq a b', 'writing', 'uniq'],
    // Límite: un `>` en un programa de awk cuenta como escritura aunque sea una comparación.
    ["awk '$1 > 5' f", 'other', 'awk'],
  ]
  for (const [cmd, category, sub] of cases) {
    expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
  }
})

test('todo lo que cambia ficheros es escribir, salvo lo que ya tiene su categoría', async () => {
  const cases: [string, string, string][] = [
    ["cat > f <<'EOF'\nhola\nEOF", 'writing', 'cat'],
    ['echo x > f', 'writing', 'echo'],
    ['printf "%s" x >> log.txt', 'writing', 'printf'],
    ['grep x f > out.txt', 'writing', 'grep'],
    ['echo x > /dev/null', 'other', 'echo'],
    ['cat f | tee /dev/null', 'other', 'tee'],
    ['mkdir -p a/b', 'writing', 'mkdir'],
    ['rm -rf dist', 'writing', 'rm'],
    ['cp a b', 'writing', 'cp'],
    ['mv a b', 'writing', 'mv'],
    ['touch f', 'writing', 'touch'],
    ['ln -s a b', 'writing', 'ln'],
    ['chmod +x s.sh', 'writing', 'chmod'],
    ['chown u f', 'writing', 'chown'],
    ['install -m 755 a /usr/local/bin/a', 'writing', 'install'],
    ['rmdir x', 'writing', 'rmdir'],
    ['truncate -s 0 log', 'writing', 'truncate'],
    ['dd if=/dev/zero of=img bs=1M count=1', 'writing', 'dd'],
    ['dd if=a', 'other', 'dd'],
    ["perl -pi -e 's/a/b/' f", 'writing', 'perl'],
    ['jq . a.json | sponge a.json', 'writing', 'sponge'],
    ['find . -name "*.tmp" -exec rm {} +', 'writing', 'find'],
    ['find . -exec grep x {} +', 'other', 'find'],
    ['ls | xargs mv -t dst', 'writing', 'mv'],
    ['echo a | xargs -n 1 grep x', 'read', 'grep'],
    ['ls | xargs -I {} foo {}', 'other', 'foo'],
    // Lo que tiene su línea la conserva aunque escriba; la prioridad decide entre segmentos.
    ['rm -rf x && scripts/check.sh', 'gate', 'check.sh'],
    ["cat > f <<'EOF'\nhola\nEOF\npnpm test", 'tests', 'pnpm test'],
    ['cp a b && git add .', 'git', 'git add'],
    ['pnpm vitest run > out.txt', 'tests', 'pnpm vitest'],
    ['python3 gen.py > out.txt', 'python', 'gen.py'],
    ['git log > log.txt', 'git', 'git log'],
  ]
  for (const [cmd, category, sub] of cases) {
    expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
  }
  // El semáforo no cambia: escribir no toma lock.
  expect(lockGroupOf('rm -rf dist && cp a b')).toBeUndefined()
  expect(lockGroupOf("cat > f <<'EOF'\nx\nEOF\nscripts/check.sh")).toBe('quality-and-db')
})

test('no es escribir: /dev/stdout y compañía, `>(…)`, ni un `>` que compara', async () => {
  const cases: [string, string, string][] = [
    ['echo x > /dev/stdout', 'other', 'echo'],
    ['echo x >> /dev/stderr', 'other', 'echo'],
    ['ls > /dev/tty', 'read', 'ls'],
    ['ls > /dev/fd/2', 'read', 'ls'],
    ['cat f | tee >(wc -l)', 'other', 'tee'],
    ['cat f | tee /dev/stderr', 'other', 'tee'],
    ['echo $((a > b))', 'other', 'echo'],
    ["awk '$1 > 5' f", 'other', 'awk'],
    ["awk '{ if ($2 > 3) print $1 }' f", 'other', 'awk'],
    ["awk '{print $1 > \"out\"}' f", 'writing', 'awk'],
    ['echo x > out.txt', 'writing', 'echo'],
  ]
  for (const [cmd, category, sub] of cases) {
    expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
  }
  expect(classifyBash('[[ $a > $b ]] && echo y').category).not.toBe('writing')
  expect(classifyBash('(( n > 3 )) && echo y').category).not.toBe('writing')
})

test('descargar o desempaquetar es escribir; git sigue siendo git', async () => {
  const cases: [string, string, string][] = [
    ['curl -sSLo out.tgz https://x', 'writing', 'curl'],
    ['curl -O https://x/a.zip', 'writing', 'curl'],
    ['curl --output a https://x', 'writing', 'curl'],
    ['curl -s https://x', 'other', 'curl'],
    ['wget https://x/a', 'writing', 'wget'],
    ['tar xzf a.tgz', 'writing', 'tar'],
    ['tar -cf a.tar dir', 'writing', 'tar'],
    ['tar tf a.tar', 'other', 'tar'],
    ['unzip a.zip', 'writing', 'unzip'],
    ['git checkout -- f', 'git', 'git checkout'],
  ]
  for (const [cmd, category, sub] of cases) {
    expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
  }
})

test('`time` se desenvuelve por su nombre base y con sus opciones: el comando que mide no queda oculto', async () => {
  // El caso real: `pnpm test` medido con /usr/bin/time y su salida a un log; es tests, no escribir.
  const real = 'mkdir -p /tmp/x && cd /repo && for i in 1 2; do uptime > /tmp/x/b.log; /usr/bin/time -f "WALL %e" pnpm test >> /tmp/x/b.log 2>&1; done'
  expect(classifyBash(real).category).toBe('tests')
  const cases: string[] = [
    'time pnpm test',
    '/usr/bin/time pnpm test',
    './time pnpm test',
    '/usr/bin/time -f "WALL %e" pnpm test',
    "/usr/bin/time -f '%e %M' pnpm test",
    '/usr/bin/time -o /tmp/t.txt -a pnpm test',
    '/usr/bin/time -p pnpm test',
    '/usr/bin/time -v pnpm test',
    '/usr/bin/time --format="%e" --output=/tmp/t.txt pnpm test',
    '/usr/bin/time --format "%e" pnpm test',
    '/usr/bin/time -- pnpm test',
    'FOO=1 /usr/bin/time -p env BAR=2 pnpm test',
    '/usr/bin/env time -f %e pnpm test',
  ]
  for (const command of cases) expect({ command, category: classifyBash(command).category }).toEqual({ command, category: 'tests' })
  // Igual que antes: lo que sigue a `time` decide la etiqueta.
  expect(classifyBash('/usr/bin/time -f "%e" git status')).toEqual(classifyBash('git status'))
})

test('gana el segmento que más cuesta: lo barato pierde y una redirección no hace escribir a un comando caro', async () => {
  const cases: [string, string, string][] = [
    // El caso real: `uptime > log` y `mkdir` son baratos; lo que cuesta es `pnpm test`.
    ['mkdir -p /tmp/x && cd /repo && for i in 1 2; do uptime > /tmp/x/b.log; /usr/bin/time -f "WALL %e" pnpm test >> /tmp/x/b.log 2>&1; done', 'tests', 'pnpm test'],
    ['echo x > f', 'writing', 'echo'],
    ["cat > f <<'EOF'\nhola\nEOF", 'writing', 'cat'],
    ['mkdir -p d && pnpm install', 'deps', 'pnpm install'],
    // Un comando caro que vuelca su salida sigue siendo lo que es; con algo barato que escribe, gana él.
    ['./bench.sh > out.txt', 'other', 'bench.sh'],
    ['mkdir -p out && ./bench.sh > out/r.txt', 'other', 'bench.sh'],
    ['uptime > b.log', 'writing', 'uptime'],
    // Empate en la misma categoría: lo barato pierde (mkdir ante tar); si no, el primero.
    ['mkdir -p d && tar xzf a.tgz -C d', 'writing', 'tar'],
    ['cp a b && mv c d', 'writing', 'cp'],
    // Escribir de verdad (no barato) gana a un comando sin categoría.
    ['./gen.sh && cp a b', 'writing', 'cp'],
    // Un bucle: `do` y `done` no ocultan el comando.
    ['for f in a b; do pnpm vitest run $f; done', 'tests', 'pnpm vitest'],
  ]
  for (const [cmd, category, sub] of cases) expect({ cmd, ...classifyBash(cmd) }).toEqual({ cmd, category, sub })
})

test('`env` se desenvuelve con sus opciones (`-i`, `-0`, `-u`, `-C`, `--`…); `-S` reparte su línea en palabras', async () => {
  const cases: string[] = [
    'env -i VAR=x pnpm install',
    'env -0 pnpm install',
    'env -u HOME pnpm install',
    'env --unset=HOME pnpm install',
    'env -C /repo pnpm install',
    'env --chdir=/repo pnpm install',
    'env -i -u A -C /repo -- B=1 pnpm install',
    '/usr/bin/env -i pnpm install',
    'env -S "pnpm install"',
    'env --split-string="VAR=1 pnpm install"',
    "env -S'pnpm install --frozen-lockfile'",
    'while ! pnpm install; do sleep 1; done',
    'if pnpm install; then echo ok; fi',
  ]
  for (const command of cases) {
    expect({ command, category: classifyBash(command).category, lock: lockGroupOf(command) }).toEqual({ command, category: 'deps', lock: 'deps' })
  }
  // `-S` sin valor no rompe nada.
  expect(classifyBash('env -S').category).toBe('other')
  // Una comilla sin cerrar no se adivina: el comando queda sin desenvolver.
  expect(lockGroupOf('env -S"pnpm install')).toBeUndefined()
})
