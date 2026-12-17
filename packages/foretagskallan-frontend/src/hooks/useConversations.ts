import { createContext, useContext } from 'react'

import type { Source } from '../common/types'

export interface Answer {
  sourced: string // the part built on the sources, with [1] markers
  general: string // general knowledge, without sources
  sources: Source[]
  validCitations?: number[] // set when the answer is complete
  followups: string[]
}

export interface Turn {
  id: string
  question: string
  askedAt: number // ms since 1970
  answer: Answer
  status: 'streaming' | 'done' | 'error'
}

export interface Conversation {
  id: string
  title: string // the first question, until the user renames it
  turns: Turn[]
  updatedAt: number
}

export interface Conversations {
  list: Conversation[] // most recent first, shown as "Senaste sökningar"
  loading: boolean // true for a moment after login, the list shows a skeleton
  pending: boolean // an answer is on its way
  get: (id: string) => Conversation | undefined
  start: (question: string) => string // new conversation, returns its id
  ask: (id: string, question: string) => string | undefined // the new turn's id
  rename: (id: string, title: string) => void
  remove: (id: string) => void
}

export const ConversationsContext = createContext<Conversations | null>(null)

export const useConversations = () => {
  const conversations = useContext(ConversationsContext)
  if (!conversations) {
    throw new Error(
      'useConversations must be used inside ConversationsProvider'
    )
  }
  return conversations
}
