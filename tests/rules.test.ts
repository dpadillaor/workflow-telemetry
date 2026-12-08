import { expect, test } from 'claude-code/testing'

import { classifyBash } from '../hooks/lib/classify'
import { hash, lockGroupOf } from '../hooks/lib/locks'
import { fileToolAllowed, worktreeAllowed } from '../hooks/lib/permissions'

const ROOT = '/home/u/repos/app'
const RULES = { autoDirs: ['tooling'], worktreeDirs: ['.claude/worktrees'] }

test('Bash se clasifica por intención, sin envoltorios', async () => {
  const cases: [string, string, string][] = [
    ['scripts/check.sh --fast main', 'gate', 'check.sh --fast'],
    ['bash scripts/check.sh', 'gate', 'check.sh (full)'],
    ['corepack pnpm verify', 'gate', 'pnpm verify'],
    ['git worktree add ../x', 'git', 'git worktree'],
    ['scripts/git-cleanup.sh --yes', 'git', 'git-cleanup.sh'],
    ['gh pr create --fill', 'gh', 'gh pr'],
    ['pnpm exec oxlint src', 'lint', 'oxlint'],
    ['pnpm -s tsc -p .', 'lint', 'pnpm tsc'],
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
