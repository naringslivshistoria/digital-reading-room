// Entry point to the answer stream. Picks how the answer is produced from
// config.rag.mode (mock, llm-only or rag); the chat and the frontend do not
// change between modes.
import config from '../../common/config'
import { llmOnlyAnswer } from './llmOnly'
import { mockAnswer } from './mock'
import { ragAnswer } from './rag'
import { AnswerEvent, AnswerRequest } from './types'

export type { AnswerEvent, AnswerRequest, Source } from './types'

export const streamAnswer = (
  request: AnswerRequest
): AsyncIterable<AnswerEvent> => {
  switch (config.rag.mode) {
    case 'llm-only':
      return llmOnlyAnswer(request)
    case 'rag':
      return ragAnswer(request)
    case 'mock':
      return mockAnswer(request)
    default: {
      // Fails typecheck if a mode in RAG_MODES is not handled above
      const unhandled: never = config.rag.mode
      throw new Error(`Unhandled RAG mode: ${unhandled}`)
    }
  }
}
