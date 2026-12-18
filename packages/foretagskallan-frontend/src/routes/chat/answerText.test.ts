import { describe, expect, it } from 'vitest'

import type { Source } from '../../common/types'
import type { Turn } from '../../hooks/useConversations'
import {
  ERROR_TEXT,
  layOut,
  sourceMeta,
  stamp,
  toParagraphs,
} from './answerText'

const source = (marker: number, page?: number): Source => ({
  marker,
  documentId: 900000 + marker,
  page,
  title: `Källa ${marker}`,
  depositor: 'Exempeldeponenten',
  snippet: '…',
})

const turn = (
  answer: Partial<Turn['answer']>,
  status: Turn['status'] = 'done'
): Turn => ({
  id: 't1',
  question: 'Fråga?',
  askedAt: 0,
  status,
  answer: { sourced: '', general: '', sources: [], followups: [], ...answer },
})

describe('toParagraphs', () => {
  it('turns [n] markers into citations and adds the heading above the sources', () => {
    const paragraphs = toParagraphs(
      turn({
        sourced: 'Exporten ökade [1]. Ett brev bekräftar det [2].',
        sources: [source(1), source(2)],
        validCitations: [1, 2],
      })
    )
    expect(paragraphs).toEqual([
      [
        { kind: 'text', text: 'Exporten ökade' },
        { kind: 'cite', text: '1' },
        { kind: 'text', text: '. Ett brev bekräftar det' },
        { kind: 'cite', text: '2' },
        { kind: 'text', text: '.' },
      ],
      [
        { kind: 'heading', text: 'Kontrollera svaret med källorna!' },
        {
          kind: 'text',
          text: 'Här är några av källorna jag hittade i företagsarkiven:',
        },
      ],
    ])
  })

  it('drops markers that have no source or that the API marked as invalid', () => {
    const [first] = toParagraphs(
      turn({
        sourced: 'Ett [1] två [2] tre [7].',
        sources: [source(1), source(2)],
        validCitations: [1],
      })
    )
    expect(first.filter((s) => s.kind === 'cite')).toEqual([
      { kind: 'cite', text: '1' },
    ])
    expect(first.map((s) => s.text).join('')).toBe('Ett1 två tre.')
  })

  it('makes the opening phrase bold only when the answer starts with it', () => {
    const lead = 'I arkivmaterialet jag har tillgång till verkar det som'
    const [withLead] = toParagraphs(
      turn({ sourced: `${lead} att det stämmer.` })
    )
    expect(withLead[0]).toEqual({ kind: 'strong', text: lead })
    const [without] = toParagraphs(turn({ sourced: 'Det stämmer.' }))
    expect(without).toEqual([{ kind: 'text', text: 'Det stämmer.' }])
  })

  it('puts general knowledge in its own paragraphs, without citations', () => {
    const paragraphs = toParagraphs(
      turn({ sourced: 'Från arkivet.', general: 'Allmänt.\n\nMer allmänt.' })
    )
    expect(paragraphs.map((p) => p.map((s) => s.text).join(''))).toEqual([
      'Från arkivet.',
      'Allmänt.',
      'Mer allmänt.',
    ])
  })

  it('hides half a marker while the answer is still arriving', () => {
    const paragraphs = toParagraphs(
      turn({ sourced: 'Exporten ökade [1', sources: [source(1)] }, 'streaming')
    )
    expect(paragraphs).toEqual([[{ kind: 'text', text: 'Exporten ökade' }]])
  })

  it('shows an error text when the answer failed or came back empty', () => {
    expect(toParagraphs(turn({ sourced: 'Halvt svar' }, 'error'))).toEqual([
      [{ kind: 'text', text: ERROR_TEXT }],
    ])
    expect(toParagraphs(turn({}))).toEqual([
      [{ kind: 'text', text: ERROR_TEXT }],
    ])
  })
})

describe('layOut', () => {
  it('counts the words in order, a citation is one word', () => {
    const { paragraphs, total } = layOut(
      turn({ sourced: 'Ett två [1]. Tre.', sources: [source(1)] })
    )
    expect(paragraphs[0].map((p) => [p.start, p.words.length])).toEqual([
      [0, 2],
      [2, 1],
      [3, 2],
    ])
    // + the heading and the line above the sources
    expect(total).toBe(5 + 4 + 9)
  })
})

describe('sourceMeta', () => {
  it('shows the archive, and the page when there is one', () => {
    expect(sourceMeta(source(1))).toBe('Exempeldeponenten')
    expect(sourceMeta(source(1, 4))).toBe('Exempeldeponenten  •  Sida 4')
  })
})

describe('stamp', () => {
  it('writes the day, date and time in Swedish', () => {
    expect(stamp(new Date(2026, 11, 17, 9, 5))).toBe('tors 17 dec. kl 09:05')
  })
})
