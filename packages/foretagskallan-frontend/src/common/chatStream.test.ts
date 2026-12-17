import { describe, expect, it } from 'vitest'

import { parseEvents } from './chatStream'
import type { AnswerEvent } from './types'

const streamOf = (chunks: string[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      const encoder = new TextEncoder()
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)))
      controller.close()
    },
  })

const collect = async (chunks: string[]) => {
  const events: AnswerEvent[] = []
  for await (const event of parseEvents(streamOf(chunks))) events.push(event)
  return events
}

describe('parseEvents', () => {
  it('reads the events of an answer', async () => {
    const events = await collect([
      'event: sources\ndata: {"sources":[]}\n\n',
      'event: delta\ndata: {"section":"sourced","text":"Hej "}\n\n',
      'event: done\ndata: {"finishReason":"stop"}\n\n',
    ])
    expect(events).toEqual([
      { event: 'sources', data: { sources: [] } },
      { event: 'delta', data: { section: 'sourced', text: 'Hej ' } },
      { event: 'done', data: { finishReason: 'stop' } },
    ])
  })

  it('puts together events that are split between chunks', async () => {
    const events = await collect([
      'event: delta\ndata: {"section":"sou',
      'rced","text":"å"}\n',
      '\nevent: delta\ndata: {"section":"general","text":"ä"}\n\n',
    ])
    expect(events.map((e) => e.data)).toEqual([
      { section: 'sourced', text: 'å' },
      { section: 'general', text: 'ä' },
    ])
  })

  it('skips blocks that are not valid events', async () => {
    const events = await collect([
      ': keep-alive\n\n',
      'event: delta\ndata: {trasig\n\n',
      'event: followups\r\ndata: {"questions":["Mer?"]}\r\n\r\n',
    ])
    expect(events).toEqual([
      { event: 'followups', data: { questions: ['Mer?'] } },
    ])
  })
})
