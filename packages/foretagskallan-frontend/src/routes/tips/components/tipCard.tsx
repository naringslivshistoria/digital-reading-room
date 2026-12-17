import { useRef } from 'react'

import type { Tip } from '../../../common/tips'
import {
  DocumentIcon,
  ExpandIcon,
  MagnifierIcon,
  QuoteIcon,
} from '../../../components/shell/icons'
import { useViewer } from '../../../hooks/useViewer'

const TAG_ICONS = {
  Källhänvisning: QuoteIcon,
  Sökteknik: MagnifierIcon,
}

// A tip as a card with photo, tag, heading and format. Opens the tip in the viewer.
// `size="small"` is the puff on the start page, `size="large"` the card on the tips page.
export const TipCard = ({
  tip,
  size,
}: {
  tip: Tip
  size: 'small' | 'large'
}) => {
  const { openTip } = useViewer()
  const button = useRef<HTMLButtonElement>(null)
  const TagIcon = TAG_ICONS[tip.tag]
  const small = size === 'small'

  return (
    <button
      ref={button}
      type="button"
      onClick={() => openTip(tip, button.current)}
      className="group relative flex h-full w-full flex-col rounded-[8px] text-left [transition:transform_.2s_ease,box-shadow_.2s_ease] hover:[transform:translateY(-3px)] hover:shadow-[0_8px_20px_rgba(0,0,0,0.07)] focus-visible:[transform:translateY(-3px)] focus-visible:shadow-[0_8px_20px_rgba(0,0,0,0.07)] focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-focus-ring"
    >
      {/* Hover: the photo is darkened and the expand icon shows in the middle of it */}
      <span className="relative block w-full after:pointer-events-none after:absolute after:inset-0 after:rounded-t-[8px] after:bg-[rgba(7,7,7,0.35)] after:opacity-0 after:[transition:opacity_.2s_ease] after:content-[''] group-hover:after:opacity-100 group-focus-visible:after:opacity-100">
        <img
          src={tip.image}
          alt=""
          className={`block w-full rounded-t-[8px] border border-container-border-default bg-white object-cover ${
            small ? 'h-[104px]' : 'aspect-[2500/1668]'
          }`}
        />
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute top-1/2 left-1/2 z-1 flex [transform:translate(-50%,-50%)] rounded-[40px] bg-[rgba(255,255,255,0.4)] text-white opacity-0 [transition:opacity_.2s_ease] group-hover:opacity-100 group-focus-visible:opacity-100 ${
            small ? 'p-[6px]' : 'p-2'
          }`}
        >
          <ExpandIcon className={`block ${small ? 'size-6' : 'size-8'}`} />
        </span>
      </span>

      <span
        className={`flex flex-[1_1_auto] flex-col items-start rounded-b-[8px] border border-t-0 border-container-border-default bg-container-surface-default [transition:background-color_.15s_ease] ${
          small
            ? 'px-[14px] pt-[14px] pb-4 font-serif text-[14px] leading-normal text-text-default'
            : 'px-5 pt-5 pb-6'
        }`}
      >
        <span
          className={`flex flex-wrap items-center gap-x-3 gap-y-2 ${
            small ? 'mb-[10px]' : 'mb-[14px]'
          }`}
        >
          <span
            className={`inline-flex w-fit items-center gap-[6px] rounded-full bg-[#cfe6ea] font-serif leading-[1.4] whitespace-nowrap text-[#191714] ${
              small
                ? 'py-[3px] pr-3 pl-2 text-[14px]'
                : 'py-1 pr-[14px] pl-[10px] text-[15px]'
            }`}
          >
            <TagIcon
              className={`block flex-none ${small ? 'size-4' : 'size-[18px]'}`}
            />
            <span className="relative top-px">{tip.tag}</span>
          </span>
        </span>
        <span
          className={`font-sans-bold font-bold text-pretty text-text-default ${
            small
              ? 'text-[16px] leading-[1.3]'
              : 'min-w-0 flex-none text-[20px] leading-[1.25]'
          }`}
        >
          {tip.title}
        </span>
        {!small && (
          <span className="mt-[10px] line-clamp-2 font-serif text-[15px] leading-[1.55] text-text-muted">
            {tip.excerpt}
          </span>
        )}
        <span
          className={`mt-auto inline-flex items-center gap-[6px] font-sans-regular leading-[1.3] whitespace-nowrap text-text-muted ${
            small ? 'pt-3 text-[12px]' : 'pt-4 text-[13px]'
          }`}
        >
          <DocumentIcon
            className={`block flex-none ${small ? 'size-[14px]' : 'size-4'}`}
          />
          {/* One text node: split text is laid out a fraction of a pixel differently */}
          <span className="relative top-px">{`PDF · ${tip.pages} sidor`}</span>
        </span>
      </span>
    </button>
  )
}
