import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router'

import { TIPS } from '../../common/tips'
import type { Tip } from '../../common/tips'
import type { Source } from '../../common/types'
import { ViewerContext } from '../../hooks/useViewer'
import { ViewerDialog } from './viewerDialog'
import { findCiteTip, fromSource, isViewerContent } from './viewerModel'
import type { ViewerContent } from './viewerModel'

interface ViewerLocationState {
  viewer?: unknown
}

// The viewer is its own step in the history, so Back closes it instead of
// leaving the page. What it shows lies in the state of that step.
// Must be rendered inside the router.
export const ViewerProvider = ({ children }: { children: ReactNode }) => {
  const location = useLocation()
  const navigate = useNavigate()
  // The element that gets the focus again when the viewer closes
  const backRef = useRef<HTMLElement | null>(null)
  // True when this page opened the step, so there is a step to go back to
  const pushedRef = useRef(false)

  const state = location.state as ViewerLocationState | null
  const content = isViewerContent(state?.viewer) ? state.viewer : null
  const isOpen = content !== null

  const show = useCallback(
    (next: ViewerContent, back?: HTMLElement | null) => {
      const { pathname, search, hash } = location
      if (!isOpen) {
        backRef.current = back ?? null
        pushedRef.current = true
      }
      // Already open: swap what is shown, without a new step
      navigate(
        { pathname, search, hash },
        { state: { ...state, viewer: next }, replace: isOpen }
      )
    },
    [location, state, isOpen, navigate]
  )

  const close = useCallback(() => {
    if (pushedRef.current) {
      navigate(-1)
      return
    }
    // Opened by Forward or a reload: stay on the page, just drop the viewer
    const { pathname, search, hash } = location
    navigate(
      { pathname, search, hash },
      { state: { ...state, viewer: undefined }, replace: true }
    )
  }, [location, state, navigate])

  useEffect(() => {
    if (!isOpen) return
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
      pushedRef.current = false
      backRef.current?.focus()
      backRef.current = null
    }
  }, [isOpen])

  const openCiteTip = useCallback(() => {
    const tip = findCiteTip(TIPS)
    if (tip) {
      show({ type: 'tip', tip })
      return
    }
    // No such tip: leave the viewer for the tips page
    navigate('/tips', { replace: true })
  }, [show, navigate])

  const viewer = useMemo(
    () => ({
      openSource: (source: Source, back?: HTMLElement | null) =>
        show({ type: 'source', source: fromSource(source) }, back),
      openTip: (tip: Tip, back?: HTMLElement | null) =>
        show({ type: 'tip', tip }, back),
    }),
    [show]
  )

  return (
    <ViewerContext value={viewer}>
      {/* The page behind cannot be reached while the viewer is open */}
      <div className="contents" inert={isOpen}>
        {children}
      </div>
      {content && (
        <ViewerDialog
          key={location.key}
          content={content}
          onClose={close}
          onCiteTip={openCiteTip}
        />
      )}
    </ViewerContext>
  )
}
