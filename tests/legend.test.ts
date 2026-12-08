import { expect, test } from 'claude-code/testing'

import type { TreeLine } from '../types'
import { legendOf } from '../hooks/ui/pane'

const agent = (status: TreeLine['status']): TreeLine => ({ branch: '', kind: 'agent', label: 'a', detail: '', ms: 0, share: 0, status, depth: 0 })

test('la leyenda solo lleva los estados que hay en el panel, en orden fijo y con una palabra', async () => {
  expect(legendOf([agent('done'), agent('running'), agent('done')])).toEqual([['running', 'working'], ['done', 'done']])
  expect(legendOf([agent('asking'), agent('queued')]).map(([, w]) => w)).toEqual(['you', 'lock'])
  expect(legendOf([])).toEqual([])
})
