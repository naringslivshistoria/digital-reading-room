// The boundary between the chat and the RAG. Access is decided by the
// student's grants, never by userId. The chat will pass the grants from the
// student's `users` row in a `grants` field (not added yet), and the RAG sets
// them in its own database for each request, where RLS filters the passages.
import { ChatMessage } from '../../common/types'

export interface AnswerRequest {
  userId: string // `sub` from the verified JWT, never from the request body. For the usage log only, never for access.
  messages: ChatMessage[]
  signal?: AbortSignal
}

// Field names follow the reading room's ES documents (fields.title, fields.depositor etc.).
export interface Source {
  marker: number // the number in [1] in the answer text
  documentId: number // the ES document's id
  page?: number // 1 = first page
  title: string
  depositor: string
  archiveInitiator?: string
  seriesSignature?: string
  seriesName?: string
  volume?: string
  snippet: string
}

export type AnswerEvent =
  | { event: 'sources'; data: { sources: Source[] } }
  | { event: 'delta'; data: { section: 'sourced' | 'general'; text: string } }
  | { event: 'citations'; data: { valid: number[]; invalid: number[] } }
  | { event: 'followups'; data: { questions: string[] } }
  | { event: 'done'; data: { finishReason: 'stop' } }
