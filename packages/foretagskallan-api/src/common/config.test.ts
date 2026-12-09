import type { Config } from './config'

// config.ts validates RAG__MODE and AUTH__SECRET when the module loads, so
// each case loads a fresh copy of the module with the env vars set.
const loadConfig = (env: Record<string, string>): Config => {
  const previous = Object.fromEntries(
    Object.keys(env).map((key) => [key, process.env[key]])
  )
  Object.assign(process.env, env)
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
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

describe('config', () => {
  it('stops at load when RAG__MODE is not a known mode', () => {
    expect(() => loadConfig({ RAG__MODE: 'rga' })).toThrow(
      'Invalid RAG__MODE "rga": must be one of mock, llm-only, rag'
    )
  })

  it('loads when RAG__MODE is a known mode', () => {
    expect(loadConfig({ RAG__MODE: 'rag' }).rag.mode).toBe('rag')
  })

  it('stops at load when AUTH__SECRET is not set outside development and test', () => {
    expect(() => loadConfig({ NODE_ENV: 'ci' })).toThrow(
      'AUTH__SECRET must be set when NODE_ENV is not development or test'
    )
  })

  it('loads the development default when NODE_ENV is development', () => {
    expect(() => loadConfig({ NODE_ENV: 'development' })).not.toThrow()
  })

  it('loads when AUTH__SECRET is set outside development and test', () => {
    expect(
      loadConfig({ NODE_ENV: 'ci', AUTH__SECRET: 'real-secret' }).auth.secret
    ).toBe('real-secret')
  })
})
