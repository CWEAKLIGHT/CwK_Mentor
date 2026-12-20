import { describe, expect, it } from 'vitest'
import { moveRecordInSubjectTabs, type SubjectTabsState } from '../src/shared/draftIsolation'

describe('moveRecordInSubjectTabs', () => {
  it('转移当前正在看的笔记时，从旧科目标签移除并自动切到目标科目聚焦该笔记', () => {
    const initial: SubjectTabsState = {
      activeSubjectId: 'english',
      openTabsBySubject: {
        english: ['rec-circuit-misplaced'],
        circuits: ['rec-c1']
      },
      lastActiveBySubject: {
        english: 'rec-circuit-misplaced',
        circuits: 'rec-c1'
      }
    }

    const next = moveRecordInSubjectTabs(initial, 'rec-circuit-misplaced', 'circuits', true)
    expect(next.activeSubjectId).toBe('circuits')
    expect(next.openTabsBySubject.english).toBeUndefined()
    expect(next.lastActiveBySubject.english).toBeUndefined()
    expect(next.openTabsBySubject.circuits).toEqual(['rec-c1', 'rec-circuit-misplaced'])
    expect(next.lastActiveBySubject.circuits).toBe('rec-circuit-misplaced')
  })

  it('转移后台非激活笔记时，静默移入目标科目且不打断当前科目视角', () => {
    const initial: SubjectTabsState = {
      activeSubjectId: 'english',
      openTabsBySubject: {
        english: ['rec-e1', 'rec-circuit-misplaced'],
        circuits: ['rec-c1']
      },
      lastActiveBySubject: {
        english: 'rec-e1',
        circuits: 'rec-c1'
      }
    }

    const next = moveRecordInSubjectTabs(initial, 'rec-circuit-misplaced', 'circuits', false)
    expect(next.activeSubjectId).toBe('english')
    expect(next.openTabsBySubject.english).toEqual(['rec-e1'])
    expect(next.lastActiveBySubject.english).toBe('rec-e1')
    expect(next.openTabsBySubject.circuits).toEqual(['rec-c1', 'rec-circuit-misplaced'])
    expect(next.lastActiveBySubject.circuits).toBe('rec-c1')
  })
})
