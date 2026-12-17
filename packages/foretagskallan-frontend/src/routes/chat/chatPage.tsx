import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router'

import { useConversations } from '../../hooks/useConversations'
import type { Conversation } from '../../hooks/useConversations'
import { useDocumentTitle } from '../../hooks/useDocumentTitle'
import { useViewer } from '../../hooks/useViewer'
import { Composer } from './components/composer'
import { Question } from './components/question'
import { Reply } from './components/reply'

// Room kept above a question that is scrolled to the top
const TOP_GAP = 72

const Chat = ({ conversation }: { conversation: Conversation }) => {
  const { ask, pending } = useConversations()
  const { openSource } = useViewer()
  const scrollRef = useRef<HTMLDivElement>(null)
  const boxes = useRef(new Map<string, HTMLDivElement>())

  // The turn asked while this page is open. It is written out word by word.
  const [liveId, setLiveId] = useState(() => {
    const last = conversation.turns.at(-1)
    return last?.status === 'streaming' ? last.id : null
  })
  const [writing, setWriting] = useState(liveId)
  const busy = pending || writing !== null
  const turnCount = conversation.turns.length

  // The latest question and its answer get a box that at least fills the chat,
  // so the question can be scrolled to the top while the answer takes shape below.
  useLayoutEffect(() => {
    const scroll = scrollRef.current
    if (!scroll) return
    boxes.current.forEach((box) => (box.style.minHeight = ''))
    const box = liveId ? boxes.current.get(liveId) : undefined
    if (!box) {
      scroll.scrollTop = scroll.scrollHeight
      return
    }
    box.style.minHeight = `${Math.max(0, scroll.clientHeight - TOP_GAP - 32)}px`
    if (turnCount > 1) {
      const top =
        box.getBoundingClientRect().top -
        scroll.getBoundingClientRect().top +
        scroll.scrollTop -
        TOP_GAP
      const still = window.matchMedia(
        '(prefers-reduced-motion: reduce)'
      ).matches
      scroll.scrollTo({
        top: Math.max(0, top),
        behavior: still ? 'auto' : 'smooth',
      })
    }
  }, [liveId, turnCount])

  const onAsk = (question: string) => {
    if (busy) return
    const turnId = ask(conversation.id, question)
    if (!turnId) return
    setLiveId(turnId)
    setWriting(turnId)
  }

  const onSettled = useCallback(
    (turnId: string) =>
      setWriting((current) => (current === turnId ? null : current)),
    []
  )

  return (
    <section
      aria-label="Samtal med AI-arkivarien"
      className="flex min-h-0 w-full flex-[1_1_0] flex-col"
    >
      <div
        ref={scrollRef}
        className="min-h-0 flex-[1_1_0] overflow-y-auto [mask-image:linear-gradient(to_bottom,transparent_0,#000_36px,#000_calc(100%-20px),transparent_100%)]"
      >
        <div
          aria-live="polite"
          className="mx-auto flex max-w-[773px] flex-col gap-10 px-6 pt-[104px] pb-8 max-md:px-4 max-md:pt-[72px] md:low-860:pt-20 md:low-720:gap-8 md:low-720:pt-16"
        >
          {conversation.turns.map((turn) => (
            <div
              key={turn.id}
              ref={(box) => {
                if (box) boxes.current.set(turn.id, box)
                else boxes.current.delete(turn.id)
              }}
              className="flex flex-col gap-10 md:low-720:gap-8"
            >
              <Question text={turn.question} />
              <Reply
                turn={turn}
                live={turn.id === liveId}
                onSettled={onSettled}
                onOpenSource={openSource}
                onAsk={onAsk}
              />
            </div>
          ))}
        </div>
      </div>
      <Composer busy={busy} onSubmit={onAsk} />
    </section>
  )
}

export const ChatPage = () => {
  useDocumentTitle('Ny chat')
  const { id } = useParams()
  const { get } = useConversations()
  const conversation = id ? get(id) : undefined

  // An unknown or removed conversation leads back to the start page
  if (!conversation) return <Navigate to="/" replace />
  return <Chat key={conversation.id} conversation={conversation} />
}
