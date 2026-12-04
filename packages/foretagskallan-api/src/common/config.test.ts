import type { Config } from './config'

// config.ts validates RAG__MODE when the module loads, so each case loads a
// fresh copy of the module with the env var set.
const loadConfig = (ragMode: string): Config => {
  const previous = process.env.RAG__MODE
  process.env.RAG__MODE = ragMode
  try {
    let config: Config | undefined
    jest.isolateModules(() => {
      // A synchronous require is the only way to load a fresh module copy
      // here: ts-jest leaves import() as-is, which needs experimental VM modules.
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      config = require('./config').default
    })
    return config as Config
  } finally {
    if (previous === undefined) delete process.env.RAG__MODE
    else process.env.RAG__MODE = previous
  }
}

describe('config', () => {
  it('stops at load when RAG__MODE is not a known mode', () => {
    expect(() => loadConfig('rga')).toThrow(
      'Invalid RAG__MODE "rga": must be one of mock, llm-only, rag'
    )
  })

  it('loads when RAG__MODE is a known mode', () => {
    expect(loadConfig('rag').rag.mode).toBe('rag')
  })
})
