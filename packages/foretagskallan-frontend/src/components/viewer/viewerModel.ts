import type { Tip } from '../../common/tips'
import type { Source } from '../../common/types'

export type SourceKind = 'foto' | 'tidning' | 'reklam' | 'ljud' | 'dokument'

export const KIND_LABELS: Record<SourceKind, string> = {
  foto: 'Fotografi',
  tidning: 'Tidning',
  reklam: 'Reklam',
  ljud: 'Ljudinspelning',
  dokument: 'Dokument',
}

export type Fact = [label: string, value: string]

// What the viewer shows about a source. Optional fields are left out of the
// view when they are missing: nothing is made up for a real source.
export interface ViewerSource {
  title: string
  from?: string // the depositor, shown as "Från …" when the archive creator is also known
  archive: string // shown as "ur arkivet för …"
  kind?: SourceKind
  format?: string // for example "PDF-dokument"
  year?: string
  photographer?: string
  extra: Fact[]
  description?: string
  motifId?: string
  caption?: string
  layout: 'page' | 'image' // standing page (PDF) or lying picture
  pages?: number // unknown for sources from the API so far
  startPage: number
}

export type ViewerContent =
  { type: 'source'; source: ViewerSource } | { type: 'tip'; tip: Tip }

// What the viewer shows is kept in the browser history, which can hold
// something older than this code. Anything else than a whole view is dropped.
export const isViewerContent = (value: unknown): value is ViewerContent => {
  if (typeof value !== 'object' || value === null) return false
  const { type, source, tip } = value as {
    type?: unknown
    source?: Partial<ViewerSource> | null
    tip?: Partial<Tip> | null
  }
  if (type === 'source') {
    return (
      typeof source?.title === 'string' &&
      typeof source.archive === 'string' &&
      Array.isArray(source.extra) &&
      (source.layout === 'page' || source.layout === 'image') &&
      typeof source.startPage === 'number'
    )
  }
  return (
    type === 'tip' &&
    typeof tip?.title === 'string' &&
    typeof tip.image === 'string' &&
    typeof tip.pages === 'number'
  )
}

// A source from the API as the viewer shows it: only what the API gives.
export const fromSource = (source: Source): ViewerSource => {
  const extra: Fact[] = []
  const series = [source.seriesSignature, source.seriesName]
    .filter(Boolean)
    .join(' ')
  if (series) extra.push(['Serie', series])
  if (source.volume) extra.push(['Volym', source.volume])
  if (source.page) extra.push(['Sida', String(source.page)])
  if (source.snippet) extra.push(['Utdrag', source.snippet])

  return {
    title: source.title,
    ...(source.archiveInitiator
      ? { from: source.depositor, archive: source.archiveInitiator }
      : { archive: source.depositor }),
    extra,
    // The API does not say what kind of file it is, a page is the default
    layout: 'page',
    startPage: source.page ?? 1,
  }
}

// The rows under the title, in the order of the design
export const sourceFacts = (source: ViewerSource): Fact[] => {
  const facts: Fact[] = []
  if (source.format) facts.push(['Format', source.format])
  if (source.year) facts.push(['Årtal', source.year])
  if (source.kind === 'foto' && source.photographer) {
    facts.push(['Fotograf', source.photographer])
  }
  facts.push(...source.extra)
  if (source.description) facts.push(['Beskrivning', source.description])
  return facts
}

// The tip about how to refer to sources, linked from the viewer
export const findCiteTip = (tips: Tip[]) =>
  tips.find((tip) => /hänvis|referer|källförteck|citera/i.test(tip.title))
