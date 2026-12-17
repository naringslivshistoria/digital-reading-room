import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { useMatch, useNavigate } from 'react-router'

import { MAX_CONVERSATIONS } from '../../common/conversationStore'
import { useConversations } from '../../hooks/useConversations'
import type { Conversation } from '../../hooks/useConversations'
import { useToast } from '../../hooks/useToast'
import { DotsIcon, PenIcon, TrashIcon } from './icons'
import { navItemBase, navLabel } from './navItem'

const menuItem =
  'flex h-10 items-center gap-[10px] rounded-[12px] px-3 py-2 text-left font-serif text-[16px] leading-normal hover:bg-list-item-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus-ring'

const RenameField = ({
  title,
  onDone,
}: {
  title: string
  onDone: (title: string | null) => void
}) => {
  const input = useRef<HTMLInputElement>(null)
  const finished = useRef(false)

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])

  const finish = (save: boolean) => {
    if (finished.current) return
    finished.current = true
    const next = (input.current?.value ?? '').replace(/\s+/g, ' ').trim()
    onDone(save && next && next !== title ? next : null)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault()
      finish(true)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      // The shell's own Escape handling (close the menu) must not run too
      event.nativeEvent.stopImmediatePropagation()
      finish(false)
    }
  }

  return (
    <input
      ref={input}
      type="text"
      defaultValue={title}
      aria-label="Nytt namn på sökningen"
      onKeyDown={onKeyDown}
      onBlur={() => finish(true)}
      className="h-10 w-full appearance-none rounded-[12px] border border-text-default bg-container-surface-default px-3 pt-[9px] pb-[7px] font-serif text-[16px] leading-normal text-text-default shadow-[inset_0_0_0_1px_var(--text-default)] outline-none"
    />
  )
}

// "Senaste sökningar": opens a conversation, with a ⋯ menu (hover or right-click) to rename and remove.
// `menuFor` is the id of the row whose menu is open, owned by the shell so Escape closes one thing at a time.
export const HistoryList = ({
  menuFor,
  setMenuFor,
  onOpen,
}: {
  menuFor: string | null
  setMenuFor: (id: string | null) => void
  onOpen: () => void
}) => {
  const { list, loading, rename, remove } = useConversations()
  const navigate = useNavigate()
  const toast = useToast()
  const current = useMatch('/chatt/:id')?.params.id
  const [renaming, setRenaming] = useState<string | null>(null)
  const firstMenuItem = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (menuFor) firstMenuItem.current?.focus()
  }, [menuFor])

  // A click anywhere else closes the menu
  useEffect(() => {
    if (!menuFor) return
    const close = (event: MouseEvent) => {
      const target = event.target as Element
      if (!target.closest('[data-history-menu], [data-history-more]')) {
        setMenuFor(null)
      }
    }
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [menuFor, setMenuFor])

  const onRemove = (conversation: Conversation) => {
    setMenuFor(null)
    remove(conversation.id)
    if (conversation.id === current) navigate('/')
    toast('Sökningen är borttagen.')
  }

  if (loading) {
    return (
      <ul
        aria-labelledby="history-title"
        aria-busy="true"
        className="flex flex-col"
      >
        <li className="mx-3 mt-4 mb-[15px] h-[9px] animate-[shimmer_1.4s_linear_infinite] rounded-[3px] bg-[linear-gradient(83deg,var(--skeleton-a)_5%,var(--skeleton-b)_43%,var(--skeleton-a)_95%)] bg-size-[200%_100%] opacity-50" />
      </ul>
    )
  }

  return (
    <ul aria-labelledby="history-title" className="flex flex-col">
      {list.length === 0 && (
        <li className="px-3 py-2 font-serif text-[14px] leading-normal text-text-muted">
          Dina sökningar sparas här
        </li>
      )}
      {list.slice(0, MAX_CONVERSATIONS).map((conversation) => {
        const { id, title } = conversation
        const menuOpen = menuFor === id
        return (
          <li
            key={id}
            data-menu-open={menuOpen || undefined}
            className="group relative"
          >
            {renaming === id ? (
              <RenameField
                title={title}
                onDone={(next) => {
                  setRenaming(null)
                  if (next) rename(id, next)
                }}
              />
            ) : (
              <>
                <button
                  type="button"
                  title={title}
                  onClick={() => {
                    onOpen()
                    navigate(`/chatt/${id}`)
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault()
                    setMenuFor(id)
                  }}
                  className={`${navItemBase} pr-10 group-hover:bg-list-item-surface-hover group-data-menu-open:bg-list-item-surface-hover`}
                >
                  {/* Long titles fade out instead of being cut off */}
                  <span
                    className={`${navLabel} min-w-0 flex-[1_1_0] overflow-hidden whitespace-nowrap [mask-image:linear-gradient(to_right,#000_calc(100%-32px),transparent)]`}
                  >
                    {title}
                  </span>
                </button>
                <button
                  type="button"
                  data-history-more={id}
                  aria-label={`Fler val för ${title}`}
                  aria-haspopup="menu"
                  onClick={(event) => {
                    event.stopPropagation()
                    setMenuFor(menuOpen ? null : id)
                  }}
                  className={`absolute top-1/2 right-1 grid size-8 [transform:translateY(-50%)] place-items-center rounded-[16px] bg-transparent text-text-muted [transition:opacity_.15s_ease,background-color_.15s_ease] opacity-0 group-hover:opacity-100 group-data-menu-open:opacity-100 hover:bg-[color-mix(in_srgb,var(--text-default)_8%,transparent)] hover:text-text-default focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus-ring [@media(hover:none)]:opacity-100`}
                >
                  <DotsIcon className="block" />
                </button>
              </>
            )}
            {menuOpen && (
              <div
                role="menu"
                data-history-menu
                className="absolute top-[calc(100%+4px)] right-1 z-5 flex min-w-[180px] flex-col rounded-[16px] bg-container-surface-default p-[6px] shadow-[0_4px_20px_rgba(0,0,0,0.1)]"
              >
                <button
                  ref={firstMenuItem}
                  type="button"
                  role="menuitem"
                  onClick={(event) => {
                    event.stopPropagation()
                    setMenuFor(null)
                    setRenaming(id)
                  }}
                  className={`${menuItem} text-text-default`}
                >
                  <PenIcon className="size-5 flex-none" />
                  <span className="relative top-px">Byt namn</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={(event) => {
                    event.stopPropagation()
                    onRemove(conversation)
                  }}
                  className={`${menuItem} text-error`}
                >
                  <TrashIcon className="size-5 flex-none" />
                  <span className="relative top-px">Ta bort</span>
                </button>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
