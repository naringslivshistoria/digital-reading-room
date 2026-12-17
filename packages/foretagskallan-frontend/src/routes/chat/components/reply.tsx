import { useEffect, useMemo, useState } from 'react'

import type { Source } from '../../../common/types'
import type { Turn } from '../../../hooks/useConversations'
import { layOut, stamp } from '../answerText'
import type { Piece } from '../answerText'
import { FollowUps } from './followUps'
import { SearchingMark } from './searchingMark'
import { Sources } from './sources'

// "Söker i arkiven…" stays at least this long, so it does not just flash by
const MIN_SEARCH_MS = 1200
// Sources and follow-up questions come into view one at a time
const STEP_MS = 110
const VISIBLE_SOURCES = 3

const wordIn = 'animate-[word-in_.22s_ease-out_both]'

const reducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches

interface ReplyProps {
  turn: Turn
  // Asked while the page was open: the answer is written out word by word
  live: boolean
  onSettled: (turnId: string) => void
  onOpenSource: (source: Source, back: HTMLElement) => void
  onAsk: (question: string) => void
}

export const Reply = ({
  turn,
  live,
  onSettled,
  onOpenSource,
  onAsk,
}: ReplyProps) => {
  const [animate] = useState(() => live && !reducedMotion())
  const [ready, setReady] = useState(!live)
  const [written, setWritten] = useState(0)
  const [steps, setSteps] = useState(0)

  const { paragraphs, total } = useMemo(() => layOut(turn), [turn])

  const done = turn.status === 'done'
  const sources = done ? turn.answer.sources : []
  const followups = done ? turn.answer.followups : []
  const sourceSteps =
    Math.min(sources.length, VISIBLE_SOURCES) +
    (sources.length > VISIBLE_SOURCES ? 1 : 0)
  const stepsTotal = sourceSteps + (followups.length ? 1 : 0)

  const searching = !ready || (turn.status === 'streaming' && total === 0)
  const writtenNow = animate ? Math.min(written, total) : total
  const textDone =
    !searching && turn.status !== 'streaming' && writtenNow >= total
  const stepsNow = animate ? steps : stepsTotal
  const settled = textDone && stepsNow >= stepsTotal

  useEffect(() => {
    if (ready) return
    const wait = MIN_SEARCH_MS - (Date.now() - turn.askedAt)
    const timer = setTimeout(() => setReady(true), Math.max(0, wait))
    return () => clearTimeout(timer)
  }, [ready, turn.askedAt])

  useEffect(() => {
    if (!animate || searching || written >= total) return
    const timer = setTimeout(
      () => setWritten((count) => count + 1),
      18 + Math.random() * 30
    )
    return () => clearTimeout(timer)
  }, [animate, searching, written, total])

  useEffect(() => {
    if (!animate || !textDone || steps >= stepsTotal) return
    const timer = setTimeout(
      () => setSteps((count) => count + 1),
      steps === 0 ? 0 : STEP_MS
    )
    return () => clearTimeout(timer)
  }, [animate, textDone, steps, stepsTotal])

  useEffect(() => {
    if (settled) onSettled(turn.id)
  }, [settled, onSettled, turn.id])

  if (searching) {
    return (
      <p className="flex items-center gap-2 text-[16px] leading-normal text-text-minimal">
        <SearchingMark className="h-[20.58px] w-[20.69px] flex-none animate-[spin_2.4s_linear_infinite]" />
        <span className="animate-[searching-pulse_1.6s_ease-in-out_infinite]">
          Söker i arkiven…
        </span>
      </p>
    )
  }

  const openCited = (marker: string, back: HTMLElement) => {
    const source = turn.answer.sources.find((s) => String(s.marker) === marker)
    if (source) onOpenSource(source, back)
  }

  const renderPiece = ({ segment, words, start }: Piece, key: number) => {
    const visible = animate
      ? words.slice(0, Math.max(0, writtenNow - start))
      : words
    if (!visible.length) return null
    // Written out: one element per word, so each can fade in. Otherwise plain text.
    const content = animate
      ? visible.map((word, index) => (
          <span key={index} className={wordIn}>
            {word}
          </span>
        ))
      : segment.text

    switch (segment.kind) {
      case 'strong':
        return (
          <strong key={key} className="font-bold">
            {content}
          </strong>
        )
      case 'heading':
        return (
          <span
            key={key}
            className="block font-sans-bold text-[17px] leading-[1.3] font-bold"
          >
            {content}
          </span>
        )
      case 'cite':
        return (
          <sup
            key={key}
            className="static align-super text-[0.7em] leading-[0]"
          >
            <button
              type="button"
              aria-label={`Källa ${segment.text}`}
              onClick={(event) => openCited(segment.text, event.currentTarget)}
              className="inline-block rounded-[4px] px-px font-sans-bold leading-none font-bold text-brand-maroon hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring"
            >
              {content}
            </button>
          </sup>
        )
      default:
        return animate ? <span key={key}>{content}</span> : content
    }
  }

  const askedAt = new Date(turn.askedAt)

  return (
    <>
      <div
        className="flex flex-col gap-3"
        aria-busy={settled ? undefined : true}
      >
        <div className="flex justify-between gap-4 px-6 font-sans-regular text-[12px] leading-normal text-text-minimal">
          <span>AI-arkivarien:</span>
          <time dateTime={askedAt.toISOString()}>{stamp(askedAt)}</time>
        </div>
        <div className="flex flex-col gap-4 rounded-[24px] border border-chat-answer-border bg-chat-reply px-6 pt-4 pb-6">
          <div>
            {paragraphs.map((pieces, index) => {
              const parts = pieces.map(renderPiece)
              if (parts.every((part) => part === null)) return null
              return (
                <p
                  key={index}
                  className="text-[16px] leading-normal text-text-default [&+p]:mt-4"
                >
                  {parts}
                </p>
              )
            })}
          </div>
          {textDone && sources.length > 0 && stepsNow > 0 && (
            <Sources
              sources={sources}
              revealed={stepsNow}
              animate={animate}
              onOpen={onOpenSource}
            />
          )}
        </div>
      </div>
      {textDone && followups.length > 0 && stepsNow >= stepsTotal && (
        <FollowUps questions={followups} animate={animate} onAsk={onAsk} />
      )}
    </>
  )
}
