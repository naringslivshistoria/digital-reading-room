import { createContext, useContext } from 'react'

import type { Source } from '../common/types'
import type { Tip } from '../common/tips'

// The full-screen preview of a source or a tip.
// `back` is the element that gets the focus again when the viewer closes.
export interface Viewer {
  openSource: (source: Source, back?: HTMLElement | null) => void
  openTip: (tip: Tip, back?: HTMLElement | null) => void
}

export const ViewerContext = createContext<Viewer>({
  openSource: () => {},
  openTip: () => {},
})

export const useViewer = () => useContext(ViewerContext)
