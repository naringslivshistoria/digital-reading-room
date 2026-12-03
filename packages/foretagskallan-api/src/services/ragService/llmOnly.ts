// Calls the LLM directly without vector search, so the answer has no sources.
// The baseline for evals: the same questions through llm-only and rag show what retrieval adds.
import { streamChat } from './llmClient'
import { AnswerEvent, AnswerRequest } from './types'

export async function* llmOnlyAnswer({
  messages,
  signal,
}: AnswerRequest): AsyncGenerator<AnswerEvent> {
  for await (const text of streamChat(messages, signal)) {
    yield { event: 'delta', data: { section: 'general', text } }
  }
  yield { event: 'done', data: { finishReason: 'stop' } }
}
