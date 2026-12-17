import { useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'

import { MAX_QUESTION_LENGTH } from '../../../common/conversationStore'
import { SendIcon } from '../../../components/shell/icons'
import {
  circleButton,
  circleButtonActive,
  circleButtonInactive,
} from '../../../components/styles'

const LINE_HEIGHT = 24
const PADDING_Y = 16

interface ComposerProps {
  // An answer is on its way: nothing can be sent
  busy: boolean
  onSubmit: (question: string) => void
}

// The field at the bottom of the chat. It grows with the text and turns
// into a taller box with the button below when the text needs more than one line.
export const Composer = ({ busy, onSubmit }: ComposerProps) => {
  const [value, setValue] = useState('')
  const formRef = useRef<HTMLFormElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const multiAt = useRef(0)
  const inactive = !value.trim() || busy

  useLayoutEffect(() => {
    const form = formRef.current
    const input = inputRef.current
    if (!form || !input || !input.offsetParent) return
    input.style.height = 'auto'
    const multi = form.dataset.multi === 'true'
    if (!multi && input.scrollHeight > LINE_HEIGHT + PADDING_Y + 2) {
      form.dataset.multi = 'true'
      multiAt.current = value.length
    } else if (
      multi &&
      (!value || (!value.includes('\n') && value.length < multiAt.current - 4))
    ) {
      form.dataset.multi = 'false'
    }
    input.style.height = 'auto'
    input.style.height = `${input.scrollHeight}px`
  }, [value])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const question = value.trim()
    if (!question || busy) return
    setValue('')
    onSubmit(question)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      formRef.current?.requestSubmit()
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[773px] flex-col gap-[10px] px-6 pt-1 pb-3 max-md:px-4 max-md:pb-[10px]">
      <p className="order-2 text-center font-sans-regular text-[12px] leading-normal text-text-minimal">
        AI kan göra fel. Undersök alltid källorna själv för att vara säker
      </p>
      <form
        ref={formRef}
        onSubmit={submit}
        className="group order-1 flex items-center gap-2 rounded-[32px] border border-input-field-border bg-input-field-surface p-[6px] text-left shadow-[0_4px_10px_rgba(0,0,0,0.05)] data-[multi=true]:flex-col data-[multi=true]:items-end data-[multi=true]:gap-0 data-[multi=true]:rounded-[25px]"
      >
        <label htmlFor="composer-input" className="sr-only">
          Sök vidare
        </label>
        <textarea
          ref={inputRef}
          id="composer-input"
          rows={1}
          placeholder="Sök vidare…"
          enterKeyHint="send"
          maxLength={MAX_QUESTION_LENGTH}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={onKeyDown}
          className="block max-h-[240px] w-full min-w-0 flex-[1_1_0] resize-none appearance-none overflow-y-auto rounded-none bg-transparent px-4 pt-[10px] pb-[6px] font-serif text-[16px] leading-normal text-text-default outline-0 group-data-[multi=true]:flex-none placeholder:text-text-minimal placeholder:opacity-100"
        />
        <button
          type="submit"
          aria-disabled={inactive}
          className={`${circleButton} ${inactive ? circleButtonInactive : circleButtonActive}`}
        >
          <span className="sr-only">Skicka</span>
          <SendIcon className="block size-6" />
        </button>
      </form>
    </div>
  )
}
