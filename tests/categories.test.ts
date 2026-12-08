import { expect, test } from 'claude-code/testing'

import { CATEGORIES, CATEGORY_LABEL, categoryOfTool, parseToolKey, toolKey } from '../hooks/telemetry/categories'

test('cada categoría tiene etiqueta (emoji y texto, sin U+FE0F) y una prioridad única', async () => {
  for (const c of CATEGORIES) {
    expect({ id: c.id, ok: /^\S+ \S/.test(c.label) }).toEqual({ id: c.id, ok: true })
    expect({ id: c.id, fe0f: c.label.includes('️') }).toEqual({ id: c.id, fe0f: false })
  }
  const priorities = CATEGORIES.map(c => c.priority)
  expect(new Set(priorities).size).toBe(priorities.length)
  const ids = CATEGORIES.map(c => c.id)
  expect(new Set(ids).size).toBe(ids.length)
  expect(Object.keys(CATEGORY_LABEL).sort()).toEqual([...ids].sort())
})

test('herramientas y Bash de lectura caen en la misma categoría; un subagente en ninguna', async () => {
  expect(categoryOfTool('Read')).toBe('read')
  expect(categoryOfTool('Edit')).toBe('writing')
  expect(categoryOfTool('mcp__x__y')).toBe('skills')
  expect(categoryOfTool('Foo')).toBe('otherTools')
  expect(categoryOfTool('Agent')).toBeUndefined()
  const key = toolKey('Bash', { category: 'read', sub: 'grep' })
  expect(parseToolKey(key)).toEqual({ category: 'read', leaf: 'grep' })
  expect(parseToolKey('bash:gate:a:b')).toEqual({ category: 'gate', leaf: 'a:b' })
  expect(parseToolKey('bash:nope:x')).toEqual({ category: 'other', leaf: 'x' })
  expect(parseToolKey('Read')).toEqual({ category: 'read', leaf: 'Read' })
})
