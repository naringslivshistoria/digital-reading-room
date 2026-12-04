// The real RAG: finds the passages the student may see (filtered on the
// student's access rights via RLS from userId) and lets the LLM answer from
// them through llmClient, with citations to the sources.
// Not built yet: there is no retrieval or index to search, so this throws.
import { AnswerEvent, AnswerRequest } from './types'

export const ragAnswer: (
  request: AnswerRequest
) => AsyncGenerator<AnswerEvent> = () => {
  throw new Error(
    'RAG mode is not built yet: retrieval and the index do not exist. Set RAG__MODE=mock or llm-only meanwhile.'
  )
}
