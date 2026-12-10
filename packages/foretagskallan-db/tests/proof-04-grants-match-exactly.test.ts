/**
 * Proof 4 (architecture.md section 10, tests 1-3): a student sees the rows of their grant at each
 * of the four levels and nothing else; no grants, a missing setting and an empty setting give
 * zero rows and no error; names with special characters match exactly.
 *
 * The rows are inserted by the writer with names that start with "P04", so no other proof's rows
 * can match these grants; the visible sets below are read from the whole table.
 */
import type pg from 'pg'
import { connectAs } from './harness'
import {
  chunkRow,
  deleteRange,
  documentRange,
  insertChunks,
  visibleChunkCount,
  visibleDocumentIds,
  withGrants,
  type ChunkRow,
} from './access/helpers'

const RANGE = documentRange(4)

/** Every document id the connection can see in the whole table, sorted. */
async function allVisibleIds(db: pg.Client): Promise<number[]> {
  const result = await db.query<{ document_id: string }>(
    'SELECT document_id::text FROM chunks ORDER BY document_id'
  )
  return result.rows.map((row) => Number(row.document_id))
}

/** The grant setting as this connection sees it right now (null when it was never set). */
async function grantSetting(db: pg.Client): Promise<string | null> {
  const result = await db.query<{ value: string | null }>(
    `SELECT current_setting('app.grants', true) AS value`
  )
  return result.rows[0].value
}

function ids(start: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => start + index)
}

// The level tree. Names repeat across branches on purpose: the same series name under another
// arkivbildare, the same volym under another series, the same arkivbildare under another deponent.
const D1 = 'P04 Ericsson'
const D2 = 'P04 Electrolux'
const A1 = 'Telefonaktiebolaget LM Ericsson (Huvudförteckning)'
const A2 = 'Ericsson Radio Systems AB'
const S1 = 'G 1 ae - Årsredovisningar'
const S2 = 'G 2 - Årsredovisningar'

const LEVEL_DOCS = {
  d1a1s1v1: ids(RANGE.from + 1_000, 3),
  d1a1s1v2: ids(RANGE.from + 2_000, 2),
  d1a1s2v1: ids(RANGE.from + 3_000, 4),
  d1a2s1v1: ids(RANGE.from + 4_000, 1),
  d2a1s1v1: ids(RANGE.from + 5_000, 5),
}

const LEVEL_ROWS: ChunkRow[] = [
  ...LEVEL_DOCS.d1a1s1v1.map((id) => chunkRow(id, [D1, A1, S1, '1'])),
  ...LEVEL_DOCS.d1a1s1v2.map((id) => chunkRow(id, [D1, A1, S1, '2'])),
  ...LEVEL_DOCS.d1a1s2v1.map((id) => chunkRow(id, [D1, A1, S2, '1'])),
  ...LEVEL_DOCS.d1a2s1v1.map((id) => chunkRow(id, [D1, A2, S1, '1'])),
  ...LEVEL_DOCS.d2a1s1v1.map((id) => chunkRow(id, [D2, A1, S1, '1'])),
]

/** Names with special characters, each its own deponent with its own number of documents. */
const SPECIAL_NAMES = {
  comma: 'P04 Bolag, AB',
  singleQuote: "P04 O'Brien & Co",
  doubleQuote: 'P04 "Citat" AB',
  backslash: 'P04 back\\slash',
  braces: 'P04 {klammer}',
  leadingSpace: ' P04 Ledande',
  trailingSpace: 'P04 Avslutande ',
  aRing: 'P04 Åbo å',
} as const
type SpecialKey = keyof typeof SPECIAL_NAMES

const SPECIAL_KEYS = Object.keys(SPECIAL_NAMES) as SpecialKey[]
const SPECIAL_DOCS = Object.fromEntries(
  SPECIAL_KEYS.map((key, index) => [
    key,
    ids(RANGE.from + 100_000 + index * 1_000, index + 1),
  ])
) as Record<SpecialKey, number[]>
const SPECIAL_ROWS: ChunkRow[] = SPECIAL_KEYS.flatMap((key) =>
  SPECIAL_DOCS[key].map((id) =>
    chunkRow(id, [SPECIAL_NAMES[key], 'Arkivbildare', 'Serie', '1'])
  )
)

/** Near misses: grants that must see none of a name's rows (and none of anything else). */
const NEAR_MISSES: Record<SpecialKey, { label: string; grants: string[] }[]> = {
  comma: [
    { label: 'the two halves as two grants', grants: ['P04 Bolag', ' AB'] },
    {
      label: 'the two halves, trimmed, as two grants',
      grants: ['P04 Bolag', 'AB'],
    },
    { label: 'without the comma', grants: ['P04 Bolag AB'] },
  ],
  singleQuote: [
    { label: 'the quote doubled', grants: ["P04 O''Brien & Co"] },
    { label: 'a typographic apostrophe', grants: ['P04 O’Brien & Co'] },
    { label: 'another case', grants: ["P04 o'brien & co"] },
  ],
  doubleQuote: [
    { label: 'without the quotes', grants: ['P04 Citat AB'] },
    {
      label: 'the quotes escaped as in array text',
      grants: ['P04 \\"Citat\\" AB'],
    },
  ],
  backslash: [
    { label: 'without the backslash', grants: ['P04 backslash'] },
    { label: 'the backslash doubled', grants: ['P04 back\\\\slash'] },
    { label: 'a slash instead', grants: ['P04 back/slash'] },
  ],
  braces: [
    { label: 'without the braces', grants: ['P04 klammer'] },
    { label: 'the whole value as array text', grants: ['{P04 {klammer}}'] },
  ],
  leadingSpace: [
    { label: 'without the leading space', grants: ['P04 Ledande'] },
    { label: 'another case', grants: [' p04 ledande'] },
  ],
  trailingSpace: [
    { label: 'without the trailing space', grants: ['P04 Avslutande'] },
    { label: 'another case', grants: ['P04 AVSLUTANDE '] },
  ],
  aRing: [
    { label: 'another case', grants: ['P04 ÅBO Å'] },
    { label: 'a plain a', grants: ['P04 Abo a'] },
    { label: 'å decomposed (a + combining ring, NFD)', grants: ['P04 Åbo å'] },
  ],
}

describe('Proof 4: a student sees exactly the rows of their grants', () => {
  let writer: pg.Client
  let reader: pg.Client

  beforeAll(async () => {
    writer = await connectAs('writer')
    reader = await connectAs('reader')
    await deleteRange(writer, RANGE)
    await insertChunks(writer, [...LEVEL_ROWS, ...SPECIAL_ROWS])
  })

  afterAll(async () => {
    await deleteRange(writer, RANGE)
    await reader.end()
    await writer.end()
  })

  describe('test 1: each of the four levels', () => {
    const cases: { level: string; grant: string; expected: number[] }[] = [
      {
        level: 'deponent',
        grant: D1,
        expected: [
          ...LEVEL_DOCS.d1a1s1v1,
          ...LEVEL_DOCS.d1a1s1v2,
          ...LEVEL_DOCS.d1a1s2v1,
          ...LEVEL_DOCS.d1a2s1v1,
        ],
      },
      {
        level: 'arkivbildare',
        grant: `${D1}>${A1}`,
        expected: [
          ...LEVEL_DOCS.d1a1s1v1,
          ...LEVEL_DOCS.d1a1s1v2,
          ...LEVEL_DOCS.d1a1s2v1,
        ],
      },
      {
        level: 'serie',
        grant: `${D1}>${A1}>${S1}`,
        expected: [...LEVEL_DOCS.d1a1s1v1, ...LEVEL_DOCS.d1a1s1v2],
      },
      {
        level: 'volym',
        grant: `${D1}>${A1}>${S1}>1`,
        expected: LEVEL_DOCS.d1a1s1v1,
      },
    ]

    it.each(cases)(
      'a $level grant sees exactly its rows',
      async ({ grant, expected }) => {
        const seen = await withGrants(reader, [grant], async (tx) => ({
          ids: await allVisibleIds(reader),
          count: await visibleChunkCount(tx),
        }))
        expect(seen.ids).toEqual([...expected].sort((a, b) => a - b))
        expect(seen.count).toBe(expected.length)
      }
    )

    it('the writer sees every row the test inserted (the counts above are a subset, not an empty table)', async () => {
      expect(await visibleDocumentIds(writer, RANGE)).toHaveLength(
        LEVEL_ROWS.length + SPECIAL_ROWS.length
      )
    })

    it('a second deponent with the same lower names sees only its own rows', async () => {
      const seen = await withGrants(reader, [D2], () => allVisibleIds(reader))
      expect(seen).toEqual(LEVEL_DOCS.d2a1s1v1)
    })

    it('a volym grant does not open the same volym number in another series or arkivbildare', async () => {
      const seen = await withGrants(reader, [`${D1}>${A1}>${S2}>1`], () =>
        allVisibleIds(reader)
      )
      expect(seen).toEqual(LEVEL_DOCS.d1a1s2v1)
    })

    it('grants at several levels see the union of their rows', async () => {
      const seen = await withGrants(
        reader,
        [`${D1}>${A2}`, `${D1}>${A1}>${S1}>2`, D2],
        () => allVisibleIds(reader)
      )
      expect(seen).toEqual(
        [
          ...LEVEL_DOCS.d1a1s1v2,
          ...LEVEL_DOCS.d1a2s1v1,
          ...LEVEL_DOCS.d2a1s1v1,
        ].sort((a, b) => a - b)
      )
    })

    it('a grant with an extra or a missing segment, or the wrong separator, sees nothing', async () => {
      expect(
        await withGrants(reader, [D1], () => allVisibleIds(reader))
      ).not.toEqual([])
      for (const grant of [
        `${D1}>${A1}>${S1}>1>1`,
        `${D1}>`,
        `${D1} > ${A1}`,
        `${A1}`,
        `${S1}`,
        '1',
        '',
      ]) {
        expect({
          grant,
          seen: await withGrants(reader, [grant], () => allVisibleIds(reader)),
        }).toEqual({
          grant,
          seen: [],
        })
      }
    })
  })

  describe('test 2: no grants, a missing setting and an empty setting give zero rows and no error', () => {
    it('no grants: zero rows on a connection that just saw rows', async () => {
      expect(
        await withGrants(reader, [D1], () => visibleChunkCount(reader))
      ).toBeGreaterThan(0)

      const seen = await withGrants(reader, [], async (tx) => ({
        setting: await grantSetting(reader),
        count: await visibleChunkCount(tx),
      }))
      expect(seen).toEqual({ setting: '{}', count: 0 })
    })

    it('a missing setting: zero rows on a connection that never set it; the same connection then sees rows', async () => {
      // The rows exist: the writer sees them.
      expect(await visibleDocumentIds(writer, RANGE)).not.toEqual([])

      const fresh = await connectAs('reader')
      try {
        // The control cannot come first here: setting grants ends the "missing" state.
        expect(await grantSetting(fresh)).toBeNull()
        expect(await visibleChunkCount(fresh)).toBe(0)
        await fresh.query('BEGIN')
        expect(await grantSetting(fresh)).toBeNull()
        expect(await visibleChunkCount(fresh)).toBe(0)
        await fresh.query('COMMIT')

        expect(
          await withGrants(fresh, [D1], () => visibleChunkCount(fresh))
        ).toBe(10)
      } finally {
        await fresh.end()
      }
    })

    it('an empty setting: zero rows on a connection used before, after a transaction-local setting was committed', async () => {
      const used = await connectAs('reader')
      try {
        expect(
          await withGrants(used, [D1], () => visibleChunkCount(used))
        ).toBe(10)

        // Outside a transaction.
        expect(await grantSetting(used)).toBe('')
        expect(await visibleChunkCount(used)).toBe(0)
        // Inside a transaction that sets nothing.
        await used.query('BEGIN')
        expect(await grantSetting(used)).toBe('')
        expect(await visibleChunkCount(used)).toBe(0)
        await used.query('COMMIT')
      } finally {
        await used.end()
      }
    })
  })

  describe('test 3: names with special characters match exactly', () => {
    it('the writer stored each name exactly as sent', async () => {
      for (const key of SPECIAL_KEYS) {
        const result = await writer.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM chunks WHERE document_id BETWEEN $1 AND $2 AND access_paths[1] = $3 AND depositor = $3',
          [RANGE.from, RANGE.to, SPECIAL_NAMES[key]]
        )
        expect({ key, n: result.rows[0].n }).toEqual({
          key,
          n: SPECIAL_DOCS[key].length,
        })
      }
    })

    it.each(SPECIAL_KEYS)(
      '%s: the exact name sees exactly its rows, each near miss sees none',
      async (key) => {
        const name = SPECIAL_NAMES[key]

        const exact = await withGrants(reader, [name], async () => ({
          grants: (
            await reader.query<{ grants: string[] }>(
              `SELECT current_setting('app.grants')::text[] AS grants`
            )
          ).rows[0].grants,
          ids: await allVisibleIds(reader),
        }))
        // The grant arrived as one element, unchanged.
        expect(exact.grants).toEqual([name])
        expect(exact.ids).toEqual(SPECIAL_DOCS[key])

        // The same name at the volym level, as the full path.
        const volym = await withGrants(
          reader,
          [`${name}>Arkivbildare>Serie>1`],
          () => allVisibleIds(reader)
        )
        expect(volym).toEqual(SPECIAL_DOCS[key])

        for (const miss of NEAR_MISSES[key]) {
          const seen = await withGrants(reader, miss.grants, () =>
            allVisibleIds(reader)
          )
          expect({ miss: miss.label, seen }).toEqual({
            miss: miss.label,
            seen: [],
          })
        }
      }
    )

    it('all the names together see the sum of their rows', async () => {
      const seen = await withGrants(reader, Object.values(SPECIAL_NAMES), () =>
        allVisibleIds(reader)
      )
      expect(seen).toEqual(SPECIAL_KEYS.flatMap((key) => SPECIAL_DOCS[key]))
    })
  })
})
