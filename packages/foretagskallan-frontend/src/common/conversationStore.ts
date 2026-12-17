import type { ChatMessage } from './types'
import type { Answer, Conversation, Turn } from '../hooks/useConversations'

// The API takes at most 20 messages of 4000 characters each
export const MAX_QUESTION_LENGTH = 4000
const MAX_MESSAGES = 20
// "Senaste sökningar" holds this many, older ones are dropped
export const MAX_CONVERSATIONS = 8

// Saved per user in the browser until the backend stores the searches
export const storageKey = (username: string) =>
  `foretagskallan-conversations:${username}`

export const emptyAnswer = (): Answer => ({
  sourced: '',
  general: '',
  sources: [],
  followups: [],
})

export const answerText = (answer: Answer) =>
  [answer.sourced, answer.general].filter(Boolean).join('\n\n')

export const loadConversations = (username: string): Conversation[] => {
  try {
    const saved: unknown = JSON.parse(
      localStorage.getItem(storageKey(username)) ?? '[]'
    )
    if (!Array.isArray(saved)) return []
    return (saved as Conversation[])
      .filter((c) => c && typeof c.id === 'string' && Array.isArray(c.turns))
      .map((c) => ({
        ...c,
        // An answer that was cut off by a reload never finishes
        turns: c.turns.map((turn) =>
          turn.status === 'streaming' ? { ...turn, status: 'error' } : turn
        ),
      }))
  } catch {
    return []
  }
}

export const saveConversations = (username: string, list: Conversation[]) => {
  try {
    localStorage.setItem(storageKey(username), JSON.stringify(list))
  } catch {
    // Full or blocked storage: the searches then only live in this tab
  }
}

// The conversation so far as the messages POST /chat wants, ending with the new question
export const toMessages = (turns: Turn[], question: string): ChatMessage[] => {
  const messages: ChatMessage[] = []
  for (const turn of turns) {
    const text = answerText(turn.answer)
    // A turn without an answer says nothing to the model
    if (turn.status !== 'done' || !text) continue
    messages.push({ role: 'user', content: turn.question })
    messages.push({
      role: 'assistant',
      content: text.slice(0, MAX_QUESTION_LENGTH),
    })
  }
  messages.push({ role: 'user', content: question })
  return messages.slice(-MAX_MESSAGES)
}
