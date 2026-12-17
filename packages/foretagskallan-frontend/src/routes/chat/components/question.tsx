import { useLayoutEffect, useRef } from 'react'

// The question bubble. Short questions get fully rounded ends.
export const Question = ({ text }: { text: string }) => {
  const ref = useRef<HTMLParagraphElement>(null)

  useLayoutEffect(() => {
    const bubble = ref.current
    if (!bubble) return
    const update = () => {
      if (!bubble.offsetParent) return
      const lineHeight = parseFloat(getComputedStyle(bubble).lineHeight) || 24
      const short = bubble.clientHeight - 24 <= lineHeight * 1.5
      bubble.style.borderRadius = short ? '999px' : ''
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [text])

  return (
    <p
      ref={ref}
      className="max-w-[600px] self-end rounded-[24px] bg-chat-question px-6 pt-[13px] pb-[11px] text-[16px] leading-normal whitespace-pre-wrap text-text-default [overflow-wrap:anywhere]"
    >
      {text}
    </p>
  )
}
