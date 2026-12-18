import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { ApiError } from '../common/api'
import { streamChat } from '../common/chatStream'
import {
  emptyAnswer,
  loadConversations,
  MAX_CONVERSATIONS,
  saveConversations,
  toMessages,
} from '../common/conversationStore'
import type { AnswerEvent } from '../common/types'
import { useAuth } from '../hooks/useAuth'
import { ConversationsContext } from '../hooks/useConversations'
import type { Answer, Conversation, Turn } from '../hooks/useConversations'

const applyEvent = (answer: Answer, { event, data }: AnswerEvent): Answer => {
  switch (event) {
    case 'sources':
      return { ...answer, sources: data.sources }
    case 'delta':
      return { ...answer, [data.section]: answer[data.section] + data.text }
    case 'citations':
      return { ...answer, validCitations: data.valid }
    case 'followups':
      return { ...answer, followups: data.questions }
    default:
      return answer
  }
}

const Store = ({
  username,
  children,
}: {
  username: string
  children: ReactNode
}) => {
  const { expire } = useAuth()
  const [list, setList] = useState(() => loadConversations(username))
  // The latest list, for the stream handlers that outlive a render
  const latest = useRef(list)
  const streams = useRef(new Map<string, AbortController>())

  const update = useCallback(
    (change: (list: Conversation[]) => Conversation[], save = true) => {
      latest.current = change(latest.current)
      setList(latest.current)
      if (save) saveConversations(username, latest.current)
    },
    [username]
  )

  const updateTurn = useCallback(
    (id: string, turnId: string, change: (turn: Turn) => Turn, save = true) =>
      update(
        (all) =>
          all.map((conversation) =>
            conversation.id === id
              ? {
                  ...conversation,
                  turns: conversation.turns.map((turn) =>
                    turn.id === turnId ? change(turn) : turn
                  ),
                }
              : conversation
          ),
        save
      ),
    [update]
  )

  const answer = useCallback(
    async (id: string, turn: Turn, earlier: Turn[]) => {
      const abort = new AbortController()
      streams.current.set(turn.id, abort)
      let finished = false
      try {
        const events = streamChat(
          toMessages(earlier, turn.question),
          abort.signal
        )
        for await (const event of events) {
          if (event.event === 'done' || event.event === 'error') {
            finished = event.event === 'done'
            break
          }
          // The words arrive many times a second, they are saved when the answer is done
          updateTurn(
            id,
            turn.id,
            (current) => ({
              ...current,
              answer: applyEvent(current.answer, event),
            }),
            event.event !== 'delta'
          )
        }
      } catch (error) {
        if (abort.signal.aborted) return
        // The login has ended or the access is gone: back to the login page
        if (
          error instanceof ApiError &&
          (error.status === 401 || error.status === 403)
        ) {
          expire()
        }
      } finally {
        streams.current.delete(turn.id)
      }
      updateTurn(id, turn.id, (current) => ({
        ...current,
        status: finished ? 'done' : 'error',
      }))
    },
    [expire, updateTurn]
  )

  const newTurn = (question: string): Turn => ({
    id: crypto.randomUUID(),
    question,
    askedAt: Date.now(),
    answer: emptyAnswer(),
    status: 'streaming',
  })

  const start = useCallback(
    (question: string) => {
      const turn = newTurn(question)
      const conversation: Conversation = {
        id: crypto.randomUUID(),
        title: question,
        turns: [turn],
        updatedAt: Date.now(),
      }
      update((all) => [conversation, ...all].slice(0, MAX_CONVERSATIONS))
      void answer(conversation.id, turn, [])
      return conversation.id
    },
    [answer, update]
  )

  const ask = useCallback(
    (id: string, question: string) => {
      const conversation = latest.current.find((c) => c.id === id)
      if (!conversation) return undefined
      const turn = newTurn(question)
      // The conversation moves to the top of the list
      update((all) => [
        {
          ...conversation,
          turns: [...conversation.turns, turn],
          updatedAt: Date.now(),
        },
        ...all.filter((c) => c.id !== id),
      ])
      void answer(id, turn, conversation.turns)
      return turn.id
    },
    [answer, update]
  )

  const rename = useCallback(
    (id: string, title: string) =>
      update((all) => all.map((c) => (c.id === id ? { ...c, title } : c))),
    [update]
  )

  const remove = useCallback(
    (id: string) => {
      const conversation = latest.current.find((c) => c.id === id)
      conversation?.turns.forEach((turn) =>
        streams.current.get(turn.id)?.abort()
      )
      update((all) => all.filter((c) => c.id !== id))
    },
    [update]
  )

  // Leaving (logout or another user): stop the answers that are still on their way
  useEffect(() => {
    const open = streams.current
    return () => open.forEach((abort) => abort.abort())
  }, [])

  const value = useMemo(
    () => ({
      list,
      loading: false,
      pending: list.some((c) =>
        c.turns.some((turn) => turn.status === 'streaming')
      ),
      get: (id: string) => list.find((c) => c.id === id),
      start,
      ask,
      rename,
      remove,
    }),
    [list, start, ask, rename, remove]
  )

  return <ConversationsContext value={value}>{children}</ConversationsContext>
}

// The user's conversations ("Senaste sökningar"). Each user has their own list.
export const ConversationsProvider = ({
  children,
}: {
  children: ReactNode
}) => {
  const { user } = useAuth()
  const username = user?.username ?? ''
  return (
    <Store key={username} username={username}>
      {children}
    </Store>
  )
}
