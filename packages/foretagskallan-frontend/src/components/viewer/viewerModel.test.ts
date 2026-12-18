import { describe, expect, it } from 'vitest'

import { TIPS } from '../../common/tips'
import type { Source } from '../../common/types'
import {
  findCiteTip,
  fromSource,
  isViewerContent,
  sourceFacts,
} from './viewerModel'

const full: Source = {
  marker: 1,
  documentId: 900001,
  page: 4,
  title: 'Styrelseprotokoll 1923',
  depositor: 'Exempeldeponenten',
  archiveInitiator: 'Exempel AB',
  seriesSignature: 'A1',
  seriesName: 'Styrelseprotokoll',
  volume: '1',
  snippet: '…beslöts att utöka exporten…',
}

const bare: Source = {
  marker: 2,
  documentId: 900003,
  title: 'Fotografi av fabriken',
  depositor: 'Exempeldeponenten',
  snippet: '',
}

describe('fromSource', () => {
  it('shows what the API gives, in a fixed order', () => {
    const view = fromSource(full)

    expect(view.title).toBe('Styrelseprotokoll 1923')
    expect(view.from).toBe('Exempeldeponenten')
    expect(view.archive).toBe('Exempel AB')
    expect(view.startPage).toBe(4)
    expect(sourceFacts(view)).toEqual([
      ['Serie', 'A1 Styrelseprotokoll'],
      ['Volym', '1'],
      ['Sida', '4'],
      ['Utdrag', '…beslöts att utöka exporten…'],
    ])
  })

  it('uses the depositor as the archive when the archive creator is missing', () => {
    const view = fromSource(bare)

    expect(view.from).toBeUndefined()
    expect(view.archive).toBe('Exempeldeponenten')
  })

  it('leaves out everything the API does not give', () => {
    const view = fromSource(bare)

    expect(sourceFacts(view)).toEqual([])
    expect(view.startPage).toBe(1)
    expect(view.pages).toBeUndefined()
    expect(view.kind).toBeUndefined()
    expect(view.format).toBeUndefined()
    expect(view.year).toBeUndefined()
    expect(view.photographer).toBeUndefined()
    expect(view.description).toBeUndefined()
    expect(view.motifId).toBeUndefined()
    expect(view.caption).toBeUndefined()
  })

  it('shows a series with only a signature or only a name', () => {
    expect(sourceFacts(fromSource({ ...bare, seriesSignature: 'F2' }))).toEqual(
      [['Serie', 'F2']]
    )
    expect(
      sourceFacts(fromSource({ ...bare, seriesName: 'Fotografier' }))
    ).toEqual([['Serie', 'Fotografier']])
  })
})

describe('sourceFacts', () => {
  it('puts format and year first and the description last', () => {
    const facts = sourceFacts({
      ...fromSource(bare),
      kind: 'foto',
      format: 'TIFF-bild',
      year: '1938',
      photographer: 'Margit Holm',
      extra: [['Om källan', 'Exempel']],
      description: 'En beskrivning.',
    })

    expect(facts.map(([label]) => label)).toEqual([
      'Format',
      'Årtal',
      'Fotograf',
      'Om källan',
      'Beskrivning',
    ])
  })

  it('only names a photographer for photographs', () => {
    const facts = sourceFacts({
      ...fromSource(bare),
      kind: 'tidning',
      photographer: 'Margit Holm',
    })

    expect(facts).toEqual([])
  })
})

describe('findCiteTip', () => {
  it('finds the tip about how to refer to sources', () => {
    expect(findCiteTip(TIPS)?.id).toBe('harvard')
  })

  it('gives nothing when there is no such tip', () => {
    expect(findCiteTip(TIPS.filter((tip) => tip.id === 'prompts'))).toBe(
      undefined
    )
  })
})

describe('isViewerContent', () => {
  it('accepts a source and a tip', () => {
    expect(isViewerContent({ type: 'source', source: fromSource(full) })).toBe(
      true
    )
    expect(isViewerContent({ type: 'tip', tip: TIPS[0] })).toBe(true)
  })

  it('drops what is not a whole view', () => {
    expect(isViewerContent(undefined)).toBe(false)
    expect(isViewerContent(true)).toBe(false)
    expect(isViewerContent({ type: 'source' })).toBe(false)
    expect(isViewerContent({ type: 'source', source: { title: 'x' } })).toBe(
      false
    )
    expect(isViewerContent({ type: 'tip', tip: { title: 'x' } })).toBe(false)
  })
})
