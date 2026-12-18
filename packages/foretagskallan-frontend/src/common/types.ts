// Mirrors foretagskallan-api (GET /auth/me and the /chat events).

export interface User {
  username: string
  firstName: string | null
  lastName: string | null
  organization?: string | null
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface Source {
  marker: number // the number in [1] in the answer text
  documentId: number
  page?: number // 1 = first page
  title: string
  depositor: string
  archiveInitiator?: string
  seriesSignature?: string
  seriesName?: string
  volume?: string
  snippet: string
}

export type AnswerSection = 'sourced' | 'general'

export type AnswerEvent =
  | { event: 'sources'; data: { sources: Source[] } }
  | { event: 'delta'; data: { section: AnswerSection; text: string } }
  | { event: 'citations'; data: { valid: number[]; invalid: number[] } }
  | { event: 'followups'; data: { questions: string[] } }
  | { event: 'done'; data: { finishReason: 'stop' } }
  | { event: 'error'; data: { message: string } }
