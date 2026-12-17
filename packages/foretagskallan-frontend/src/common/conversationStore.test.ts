import { beforeEach, describe, expect, it } from 'vitest'

import type { Conversation, Turn } from '../hooks/useConversations'
import {
  loadConversations,
  saveConversations,
  storageKey,
  toMessages,
} from './conversationStore'

const turn = (
  question: string,
  sourced: string,
  status: Turn['status']
): Turn => ({
  id: question,
  question,
  askedAt: 0,
  status,
  answer: { sourced, general: '', sources: [], followups: [] },
})

describe('toMessages', () => {
  it('sends the earlier questions and answers, then the new question', () => {
    const messages = toMessages([turn('Ett?', 'Svar ett.', 'done')], 'Två?')
    expect(messages).toEqual([
      { role: 'user', content: 'Ett?' },
      { role: 'assistant', content: 'Svar ett.' },
      { role: 'user', content: 'Två?' },
    ])
  })

  it('leaves out turns that never got an answer', () => {
    const messages = toMessages(
      [turn('Ett?', '', 'error'), turn('Två?', 'Svar två.', 'done')],
      'Tre?'
    )
    expect(messages.map((m) => m.content)).toEqual([
      'Två?',
      'Svar två.',
      'Tre?',
    ])
  })

  it('keeps within the 20 messages the API accepts, ending with the question', () => {
    const turns = Array.from({ length: 15 }, (_, i) =>
      turn(`Fråga ${i}`, `Svar ${i}`, 'done')
    )
    const messages = toMessages(turns, 'Sist?')
    expect(messages).toHaveLength(20)
    expect(messages.at(-1)).toEqual({ role: 'user', content: 'Sist?' })
  })
})

describe('saved conversations', () => {
  beforeEach(() => localStorage.clear())

  const conversation: Conversation = {
    id: 'c1',
    title: 'Ett?',
    updatedAt: 1,
    turns: [turn('Ett?', 'Halvt', 'streaming')],
  }

  it('are kept per user', () => {
    saveConversations('a@skola.se', [conversation])
    expect(loadConversations('b@skola.se')).toEqual([])
    expect(loadConversations('a@skola.se')).toHaveLength(1)
  })

  it('marks an answer that was cut off as failed when loaded again', () => {
    saveConversations('a@skola.se', [conversation])
    expect(loadConversations('a@skola.se')[0].turns[0].status).toBe('error')
  })

  it('gives an empty list when what is saved cannot be read', () => {
    localStorage.setItem(storageKey('a@skola.se'), '{inte json')
    expect(loadConversations('a@skola.se')).toEqual([])
  })
})
