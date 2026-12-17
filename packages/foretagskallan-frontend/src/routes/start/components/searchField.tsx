import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { useLocation } from 'react-router'

import { MAX_QUESTION_LENGTH } from '../../../common/conversationStore'
import { SearchFieldIcon, SendIcon } from '../../../components/shell/icons'

// One line of text (24) plus the padding (16) and a margin for rounding
const ONE_LINE_HEIGHT = 24 + 16 + 2

// The question field on the start page. It grows with the text: with several lines the
// icon stays at the top and the button moves down to the right (as in the chat).
export const SearchField = ({
  onSearch,
}: {
  onSearch: (question: string) => void
}) => {
  const location = useLocation()
  const [value, setValue] = useState('')
  const form = useRef<HTMLFormElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  // The length of the text when the field became multi-line
  const multiAt = useRef(0)

  // The layout is measured, so the multi-line mode is set straight on the element
  const fit = () => {
    const field = input.current
    const wrap = form.current
    if (!field || !wrap || !field.offsetParent) return
    const text = field.value
    const multi = wrap.hasAttribute('data-multi')
    field.style.height = 'auto'
    if (!multi && field.scrollHeight > ONE_LINE_HEIGHT) {
      wrap.setAttribute('data-multi', '')
      multiAt.current = text.length
    } else if (
      multi &&
      (!text || (!text.includes('\n') && text.length < multiAt.current - 4))
    ) {
      wrap.removeAttribute('data-multi')
    }
    field.style.height = 'auto'
    field.style.height = `${field.scrollHeight}px`
  }

  useLayoutEffect(fit, [value])

  useEffect(() => {
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  // Coming here from another page puts the cursor in the field, a first load does not
  useEffect(() => {
    if (location.key !== 'default') input.current?.focus()
  }, [location.key])

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    const question = value.trim()
    if (!question) {
      input.current?.focus()
      return
    }
    onSearch(question)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      form.current?.requestSubmit()
    }
  }

  return (
    <form
      ref={form}
      role="search"
      aria-labelledby="search-title"
      onSubmit={onSubmit}
      className="group flex w-full items-center gap-2 rounded-[32px] border border-input-field-border bg-input-field-surface py-[6px] pr-[6px] pl-3 text-left shadow-[0_4px_10px_rgba(0,0,0,0.05)] data-multi:flex-wrap data-multi:items-start data-multi:gap-y-0 data-multi:rounded-[25px]"
    >
      <SearchFieldIcon className="size-6 flex-none text-text-minimal group-data-multi:mt-2" />
      <label htmlFor="search-input" className="sr-only">
        Fråga AI-arkivarien
      </label>
      <textarea
        ref={input}
        id="search-input"
        name="q"
        rows={1}
        placeholder="Vad vill du söka efter?"
        autoComplete="off"
        enterKeyHint="search"
        maxLength={MAX_QUESTION_LENGTH}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        className="block h-10 max-h-[240px] min-w-0 flex-[1_1_0] resize-none appearance-none overflow-y-auto rounded-none bg-transparent pt-[10px] pb-[6px] font-serif text-[16px] leading-normal text-text-default outline-0 group-data-multi:flex-[1_1_calc(100%-40px)] placeholder:text-text-minimal placeholder:opacity-100"
      />
      <button
        type="submit"
        className="grid size-10 flex-none place-items-center rounded-[36px] bg-button-surface-primary-default p-2 text-button-content-primary-default [transition:background-color_.15s_ease] group-data-multi:ml-auto hover:bg-button-surface-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <span className="sr-only">Sök</span>
        <SendIcon className="block size-6" />
      </button>
    </form>
  )
}
