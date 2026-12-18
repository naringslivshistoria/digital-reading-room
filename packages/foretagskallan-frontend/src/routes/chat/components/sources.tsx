import { useState } from 'react'

import type { Source } from '../../../common/types'
import { DocumentIcon } from '../../../components/shell/icons'
import { sourceMeta } from '../answerText'
import { OpenIcon } from './icons'

const VISIBLE = 3
const appear = 'animate-[source-in_.22s_ease-out_both]'

interface SourcesProps {
  sources: Source[]
  // How many of the cards (and then the "see all" button) have come into view
  revealed: number
  animate: boolean
  onOpen: (source: Source, back: HTMLElement) => void
}

export const Sources = ({
  sources,
  revealed,
  animate,
  onOpen,
}: SourcesProps) => {
  const [open, setOpen] = useState(false)
  const many = sources.length > VISIBLE
  const first = Math.min(sources.length, VISIBLE)
  const allLabel = `Se alla ${sources.length} källor`

  return (
    <div className="flex flex-col gap-3">
      {sources.map((source, index) => {
        const extra = index >= VISIBLE
        if (extra ? !open : index >= revealed) return null
        // The third card fades out downwards, so it shows that there are more
        const peek = many && !open && index === VISIBLE - 1
        return (
          <button
            key={source.marker}
            type="button"
            aria-haspopup="dialog"
            onClick={(event) => onOpen(source, event.currentTarget)}
            className={`flex w-full items-center gap-4 rounded-[8px] border border-chat-link-border bg-chat-link-surface px-4 py-[14px] text-left text-text-default transition-colors hover:bg-chat-link-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
              peek
                ? '[mask-image:linear-gradient(to_bottom,#000_10%,transparent_92%)]'
                : ''
            } ${extra ? 'animate-[source-in_.2s_ease_both]' : animate ? appear : ''}`}
          >
            <span
              aria-label={`Källa ${source.marker}`}
              className="-mr-1 flex size-[22px] flex-none items-center justify-center rounded-full bg-brand-maroon pt-[2.5px] font-sans-bold text-[12px] leading-none font-bold text-container-surface-default tabular-nums"
            >
              {source.marker}
            </span>
            <span
              aria-hidden="true"
              className="grid size-[38px] flex-none place-items-center rounded-[4px] border border-chat-link-border bg-container-surface-default text-text-muted"
            >
              <DocumentIcon className="block size-5" />
            </span>
            <span className="flex min-w-0 flex-[1_1_0] flex-col font-sans-medium leading-[1.3] font-medium">
              <span className="font-sans-bold text-[16px] leading-[1.3] font-bold text-text-default">
                {source.title}
              </span>
              <span className="text-[14px] leading-normal whitespace-pre-wrap text-text-muted">
                {sourceMeta(source)}
              </span>
            </span>
            <OpenIcon className="block size-6 flex-none text-text-default" />
          </button>
        )
      })}
      {many && revealed > first && (
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className={`self-stretch pt-2 text-center font-sans-medium text-[14px] leading-normal font-medium text-text-muted transition-colors hover:text-error focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring ${
            open ? '' : '-mt-1'
          } ${animate ? appear : ''}`}
        >
          {open ? 'Visa färre källor' : allLabel}
        </button>
      )}
    </div>
  )
}
