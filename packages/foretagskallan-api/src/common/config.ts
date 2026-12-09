import configPackage from '@iteam/config'

export const RAG_MODES = ['mock', 'llm-only', 'rag'] as const
export type RagMode = (typeof RAG_MODES)[number]

interface Postgres {
  host: string
  user: string
  password: string
  database: string
  port: number
}

export interface Config {
  port: number
  corsOrigin: string
  postgres: Postgres
  auth: {
    secret: string
    expiresIn: number
    maxFailedLoginAttempts: number
    cookieName: string
    cookieDomain: string
    cookieSecure: boolean
  }
  llm: {
    baseUrl: string
    apiKey: string
    model: string
    systemPrompt: string
  }
  rag: {
    mode: RagMode
    mockDelayMs: number
  }
}

const DEV_SECRET =
  'Kungen, Drottningen, Kronprinsessan och Prins Daniel höll i dag ett videomöte med Kungl. Vetenskapsakademien.'
const DEV_ENVS = ['development', 'test']

const config = configPackage({
  file: `${__dirname}/../../config.json`,
  defaults: {
    port: 4010,
    corsOrigin: 'http://localhost:5173',
    postgres: {
      host: '127.0.0.1',
      user: 'postgres',
      password: 'postgrespassword',
      database: 'readingroom',
      port: 5433,
    },
    auth: {
      secret: DEV_SECRET,
      expiresIn: 10800, // seconds
      maxFailedLoginAttempts: 3,
      cookieName: 'foretagskallan',
      cookieDomain: 'localhost',
      cookieSecure: false,
    },
    llm: {
      // Any OpenAI-compatible provider within the EU (e.g. Azure OpenAI v1, Berget, vLLM)
      baseUrl: 'http://localhost:8000/v1',
      apiKey: '',
      model: '',
      systemPrompt:
        'Du är Företagskällan, en assistent som hjälper elever att utforska svensk näringslivshistoria. Svara på svenska.',
    },
    rag: {
      // mock = made-up answer with sources, llm-only = the LLM directly without sources,
      // rag = the real pipeline (not built yet; errors until retrieval exists)
      mode: 'mock',
      mockDelayMs: 40, // pause between words in the mock, so the streaming is visible
    },
  },
})

const ragMode = (config.get('rag') as { mode: string }).mode
if (!(RAG_MODES as readonly string[]).includes(ragMode)) {
  throw new Error(
    `Invalid RAG__MODE "${ragMode}": must be one of ${RAG_MODES.join(', ')}`
  )
}

const secret = (config.get('auth') as { secret: string }).secret
// Deployments may set any NODE_ENV (the other services use "ci"), so only
// the known local environments may run with the committed default.
if (secret === DEV_SECRET && !DEV_ENVS.includes(process.env.NODE_ENV ?? '')) {
  throw new Error(
    `AUTH__SECRET must be set when NODE_ENV is not ${DEV_ENVS.join(' or ')}`
  )
}

export default {
  port: config.get('port'),
  corsOrigin: config.get('corsOrigin'),
  postgres: config.get('postgres'),
  auth: config.get('auth'),
  llm: config.get('llm'),
  rag: config.get('rag'),
} as Config
