// Entry point to the answer stream. The mock is replaced by the real RAG once it
// exists; the chat and the frontend should not need to change.
import config from '../../common/config'
import { llmOnlyAnswer } from './llmOnly'
import { mockAnswer } from './mock'
import { AnswerEvent, AnswerRequest } from './types'

export type { AnswerEvent, AnswerRequest, Source } from './types'

export const streamAnswer = (
  request: AnswerRequest
): AsyncIterable<AnswerEvent> =>
  config.rag.mode === 'llm-only' ? llmOnlyAnswer(request) : mockAnswer(request)
