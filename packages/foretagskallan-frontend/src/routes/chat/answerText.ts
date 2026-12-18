import type { Source } from '../../common/types'
import type { Answer, Turn } from '../../hooks/useConversations'

export interface Segment {
  kind: 'text' | 'strong' | 'heading' | 'cite'
  text: string
}

// The design starts every answer with this phrase in bold. It is only made bold
// when the answer really begins with it, nothing is added to the answer.
const LEAD = 'I arkivmaterialet jag har tillgång till verkar det som'

const SOURCES_HEAD: Segment[] = [
  { kind: 'heading', text: 'Kontrollera svaret med källorna!' },
  {
    kind: 'text',
    text: 'Här är några av källorna jag hittade i företagsarkiven:',
  },
]

export const ERROR_TEXT =
  'Det gick inte att få fram ett svar just nu. Försök igen om en stund.'

const paragraphsOf = (text: string) =>
  text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)

// Splits a paragraph at the [1] markers. A marker without a source is dropped.
const withCitations = (paragraph: string, markers: Set<number>): Segment[] => {
  const segments: Segment[] = []
  let rest = paragraph
  if (rest.startsWith(LEAD)) {
    segments.push({ kind: 'strong', text: LEAD })
    rest = rest.slice(LEAD.length)
  }
  let last = 0
  for (const match of rest.matchAll(/\s*\[(\d{1,3})\]/g)) {
    const before = rest.slice(last, match.index)
    if (before) segments.push({ kind: 'text', text: before })
    if (markers.has(Number(match[1]))) {
      segments.push({ kind: 'cite', text: match[1] })
    }
    last = match.index + match[0].length
  }
  const tail = rest.slice(last)
  if (tail) segments.push({ kind: 'text', text: tail })
  return segments
}

const citable = (answer: Answer) => {
  const markers = answer.sources.map((source) => source.marker)
  // Until the API has checked the citations, every source can be pointed at
  const valid = answer.validCitations
  return new Set(valid ? markers.filter((m) => valid.includes(m)) : markers)
}

// The answer as paragraphs of segments, in the order they are shown
export const toParagraphs = ({ answer, status }: Turn): Segment[][] => {
  if (status === 'error') return [[{ kind: 'text', text: ERROR_TEXT }]]

  const streaming = status === 'streaming'
  // Half a marker at the end of what has arrived so far, for example "[1"
  const sourced = streaming
    ? answer.sourced.replace(/\s*\[\d{0,3}$/, '')
    : answer.sourced
  const markers = citable(answer)

  const paragraphs = [
    ...paragraphsOf(sourced).map((p) => withCitations(p, markers)),
    ...paragraphsOf(answer.general).map((text): Segment[] => [
      { kind: 'text', text },
    ]),
  ]
  if (streaming) return paragraphs
  if (!paragraphs.length) return [[{ kind: 'text', text: ERROR_TEXT }]]
  return answer.sources.length ? [...paragraphs, SOURCES_HEAD] : paragraphs
}

// The pieces the answer is written out in, one at a time
const toWords = (text: string) => text.match(/\s*\S+\s*/g) ?? []

export interface Piece {
  segment: Segment
  words: string[]
  start: number // the place of the first word in the whole answer
}

// Every segment with its words, and the number of words in the whole answer
export const layOut = (turn: Turn) => {
  const paragraphs: Piece[][] = []
  let total = 0
  for (const segments of toParagraphs(turn)) {
    const pieces: Piece[] = []
    for (const segment of segments) {
      const words =
        segment.kind === 'cite' ? [segment.text] : toWords(segment.text)
      pieces.push({ segment, words, start: total })
      total += words.length
    }
    paragraphs.push(pieces)
  }
  return { paragraphs, total }
}

// The line under the title on a source card
export const sourceMeta = ({ depositor, page }: Source) =>
  page ? `${depositor}  •  Sida ${page}` : depositor

const DAYS = ['sön', 'mån', 'tis', 'ons', 'tors', 'fre', 'lör']
const MONTHS = [
  'jan.',
  'feb.',
  'mars',
  'apr.',
  'maj',
  'juni',
  'juli',
  'aug.',
  'sep.',
  'okt.',
  'nov.',
  'dec.',
]

// For example "tors 17 dec. kl 09:05"
export const stamp = (date: Date) => {
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${DAYS[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]} kl ${hours}:${minutes}`
}
