import type { RefObject } from 'react'
import { Link, useMatch } from 'react-router'

import { Logotype } from '../logotype'
import { HistoryList } from './historyList'
import { ArchivesIcon, NewChatIcon, TipsIcon } from './icons'
import { navItem, navLabel } from './navItem'
import { Profile } from './profile'

export const Sidebar = ({
  navOpen,
  closeNav,
  goToStart,
  menuFor,
  setMenuFor,
  profileOpen,
  setProfileOpen,
  profileButton,
}: {
  navOpen: boolean
  closeNav: () => void
  goToStart: () => void
  menuFor: string | null
  setMenuFor: (id: string | null) => void
  profileOpen: boolean
  setProfileOpen: (open: boolean) => void
  profileButton: RefObject<HTMLButtonElement | null>
}) => {
  const onStart = useMatch('/')
  const onArchives = useMatch('/foretagsarkiven')
  const onTips = useMatch('/tips')

  return (
    // Up to 900 px the menu slides in from the left, above a scrim
    <nav
      id="sidebar"
      aria-label="Huvudmeny"
      className={`flex w-[284px] flex-none flex-col justify-between overflow-y-auto border-r border-container-border-default bg-container-surface-default max-md:fixed max-md:top-0 max-md:bottom-0 max-md:left-0 max-md:z-40 max-md:pt-[env(safe-area-inset-top,0px)] max-md:pb-[env(safe-area-inset-bottom,0px)] md:sticky md:top-0 md:h-(--dvh) ${
        navOpen
          ? 'max-md:visible max-md:[transform:none] max-md:shadow-[0_0_40px_rgba(0,0,0,0.15)] max-md:[transition:transform_.2s_ease]'
          : 'max-md:invisible max-md:[transform:translateX(-100%)] max-md:[transition:transform_.2s_ease,visibility_0s_linear_.2s]'
      }`}
    >
      <div className="flex flex-col gap-12 py-6 md:low-720:gap-7 md:low-720:py-4">
        <button
          type="button"
          title="Till startsidan"
          onClick={goToStart}
          className="flex w-fit items-center rounded-[6px] px-5 text-left text-text-default focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring"
        >
          <Logotype />
        </button>

        <ul className="flex flex-col px-3">
          <li>
            <button
              type="button"
              aria-current={onStart ? 'page' : undefined}
              onClick={goToStart}
              className={navItem}
            >
              <NewChatIcon className="block size-6 flex-none" />
              <span className={navLabel}>Ny chat</span>
            </button>
          </li>
          <li>
            <Link
              to="/foretagsarkiven"
              aria-current={onArchives ? 'page' : undefined}
              onClick={closeNav}
              className={navItem}
            >
              <ArchivesIcon className="block size-6 flex-none" />
              <span className={navLabel}>Företag i arkiven</span>
            </Link>
          </li>
          <li>
            <Link
              to="/tips"
              aria-current={onTips ? 'page' : undefined}
              onClick={closeNav}
              className={navItem}
            >
              <TipsIcon className="block size-6 flex-none" />
              <span className={navLabel}>Tips</span>
            </Link>
          </li>
        </ul>

        <div className="px-3">
          <h2
            id="history-title"
            className="px-3 py-2 font-sans-bold text-[14px] leading-[1.3] font-bold text-text-default md:low-720:py-1"
          >
            Senaste sökningar
          </h2>
          <HistoryList
            menuFor={menuFor}
            setMenuFor={setMenuFor}
            onOpen={closeNav}
          />
        </div>
      </div>

      <Profile
        open={profileOpen}
        setOpen={setProfileOpen}
        buttonRef={profileButton}
      />
    </nav>
  )
}
