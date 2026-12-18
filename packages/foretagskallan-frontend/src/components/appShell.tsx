import { useCallback, useEffect, useRef, useState } from 'react'
import { Outlet, useLocation, useMatch, useNavigate } from 'react-router'

import { Logotype } from './logotype'
import { MenuIcon } from './shell/icons'
import { Sidebar } from './shell/sidebar'

// The logged-in frame: side menu (a drawer with a top bar up to 900 px) and the page beside it.
export const AppShell = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const inChat = Boolean(useMatch('/chatt/:id'))
  const onStart = Boolean(useMatch('/'))

  const [navOpen, setNavOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  // The row in "Senaste sökningar" whose ⋯ menu is open
  const [menuFor, setMenuFor] = useState<string | null>(null)
  const menuButton = useRef<HTMLButtonElement>(null)
  const profileButton = useRef<HTMLButtonElement>(null)

  const closeNav = useCallback(() => setNavOpen(false), [])

  // A new page closes whatever was open
  const [shownKey, setShownKey] = useState(location.key)
  if (shownKey !== location.key) {
    setShownKey(location.key)
    setNavOpen(false)
    setProfileOpen(false)
    setMenuFor(null)
  }

  // "Ny chat" and the logotype: the start page with an empty question field
  const goToStart = () => {
    closeNav()
    navigate('/', { replace: onStart })
  }

  // Escape closes one thing at a time and gives the focus back to its button
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (menuFor) {
        setMenuFor(null)
        document
          .querySelector<HTMLElement>(`[data-history-more="${menuFor}"]`)
          ?.focus()
      } else if (profileOpen) {
        setProfileOpen(false)
        profileButton.current?.focus()
      } else if (navOpen) {
        setNavOpen(false)
        menuButton.current?.focus()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [menuFor, profileOpen, navOpen])

  // The chat fills the height and scrolls inside, the text pages lie edge to edge
  let mainLayout = 'items-stretch'
  if (inChat) {
    mainLayout = 'min-h-0 items-center overflow-hidden'
  } else if (onStart) {
    mainLayout =
      'items-center max-md:px-4 max-md:pt-14 max-md:pb-16 md:px-8 md:pt-[clamp(48px,calc(21.5vh/var(--vz)),220px)] md:pb-[clamp(24px,calc(7vh/var(--vz)),72px)]'
  }

  return (
    <div
      className={`flex min-h-(--dvh) max-md:flex-col max-md:before:fixed max-md:before:inset-x-0 max-md:before:top-0 max-md:before:z-21 max-md:before:h-[env(safe-area-inset-top,0px)] max-md:before:bg-container-surface-default max-md:before:content-[''] ${
        inChat ? 'h-(--dvh)' : ''
      }`}
    >
      <header className="hidden max-md:sticky max-md:top-[env(safe-area-inset-top,0px)] max-md:z-20 max-md:flex max-md:items-center max-md:gap-2 max-md:border-b max-md:border-container-border-default max-md:bg-container-surface-default max-md:px-4 max-md:py-3">
        <button
          ref={menuButton}
          type="button"
          aria-expanded={navOpen}
          aria-controls="sidebar"
          onClick={() => setNavOpen(!navOpen)}
          className="grid size-10 place-items-center rounded-[20px] text-text-default focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring"
        >
          <span className="sr-only">Meny</span>
          <MenuIcon className="block size-6 flex-none" />
        </button>
        <button
          type="button"
          title="Till startsidan"
          onClick={goToStart}
          className="flex w-fit items-center rounded-[6px] text-left text-text-default focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring"
        >
          <Logotype />
        </button>
      </header>
      <div
        onClick={closeNav}
        className={
          navOpen
            ? 'hidden max-md:fixed max-md:inset-0 max-md:z-30 max-md:block max-md:bg-[rgba(0,0,0,0.3)]'
            : 'hidden'
        }
      />

      <Sidebar
        navOpen={navOpen}
        closeNav={closeNav}
        goToStart={goToStart}
        menuFor={menuFor}
        setMenuFor={setMenuFor}
        profileOpen={profileOpen}
        setProfileOpen={setProfileOpen}
        profileButton={profileButton}
      />

      <main
        className={`relative flex min-w-0 flex-[1_1_0] flex-col justify-start ${mainLayout}`}
      >
        <Outlet />
      </main>
    </div>
  )
}
