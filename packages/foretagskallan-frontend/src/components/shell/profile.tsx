import { useEffect } from 'react'
import type { RefObject } from 'react'

import { useAuth } from '../../hooks/useAuth'
import { AvatarIcon, ChevronIcon, LogoutIcon } from './icons'

// The logged-in user at the bottom of the side menu, with a menu that opens upwards
export const Profile = ({
  open,
  setOpen,
  buttonRef,
}: {
  open: boolean
  setOpen: (open: boolean) => void
  buttonRef: RefObject<HTMLButtonElement | null>
}) => {
  const { user, logout } = useAuth()
  const name =
    [user?.firstName, user?.lastName].filter(Boolean).join(' ') ||
    user?.username

  // A click anywhere else closes the menu
  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!(event.target as Element).closest('[data-profile]')) setOpen(false)
    }
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [open, setOpen])

  return (
    <div data-profile className="relative p-2">
      {open && (
        <ul
          id="profile-menu"
          className="absolute right-3 bottom-full left-3 z-2 flex flex-col gap-[2px] rounded-[16px] bg-container-surface-default p-[6px] shadow-[0_4px_20px_rgba(0,0,0,0.1)]"
        >
          <li>
            <button
              type="button"
              onClick={() => void logout()}
              className="flex h-10 w-full items-center justify-between rounded-[12px] bg-transparent py-2 pr-2 pl-[10px] font-serif text-[16px] leading-normal text-text-default hover:bg-list-item-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
            >
              <span className="relative top-px">Logga ut</span>
              <LogoutIcon className="block size-6 flex-none" />
            </button>
          </li>
        </ul>
      )}
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls="profile-menu"
        onClick={() => setOpen(!open)}
        className="group flex w-full items-center justify-between rounded-[16px] bg-container-surface-default px-[6px] text-left hover:bg-list-item-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
      >
        <span className="flex h-12 min-w-0 items-center gap-4">
          {/* On hover the avatar is toned down so it still shows against the row */}
          <span className="flex rounded-[12px] border border-avatar-border bg-avatar-surface p-[6px] text-avatar-icon [transition:background-color_.15s_ease] group-hover:bg-[color-mix(in_srgb,var(--avatar-surface)_25%,var(--list-item-surface))]">
            <AvatarIcon className="block size-6 flex-none" />
          </span>
          <span className="flex min-w-0 flex-col pb-1 leading-normal">
            <span className="font-serif text-[14px] text-text-default">
              {name}
            </span>
            {user?.organization && (
              <span className="font-sans-regular text-[12px] text-text-muted">
                {user.organization}
              </span>
            )}
          </span>
        </span>
        <ChevronIcon
          className={`block size-6 flex-none text-icon-minimal [transition:transform_.15s_ease] ${
            open ? '[transform:rotate(180deg)]' : ''
          }`}
        />
      </button>
    </div>
  )
}
