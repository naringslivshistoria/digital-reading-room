// The real RAG: finds the passages the student may see and lets the LLM
// answer from them through llmClient, with citations to the sources. What the
// student may see comes from the grants passed in with the request, not from
// userId: the RAG sets them in its own database, where RLS filters the passages.
// Not built yet: there is no retrieval or index to search, so this throws.
import { AnswerEvent, AnswerRequest } from './types'

export const ragAnswer: (
  request: AnswerRequest
) => AsyncGenerator<AnswerEvent> = () => {
  throw new Error(
    'RAG mode is not built yet: retrieval and the index do not exist. Set RAG__MODE=mock or llm-only meanwhile.'
  )
}
