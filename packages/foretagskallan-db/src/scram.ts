import crypto from 'node:crypto'

/** The iteration count setup uses for the verifiers it stores (PostgreSQL's default). */
export const DEFAULT_SCRAM_ITERATIONS = 4096

/**
 * The highest iteration count setup will hash when it compares a stored verifier with a
 * password (spec D14). Whoever stores a password chooses the count, so without a cap a stored
 * verifier could make setup hash for minutes. A verifier above the cap is reported, not hashed.
 */
export const MAX_SCRAM_ITERATIONS = 100_000

/** True for a non-empty string of printable ASCII (0x20–0x7E). SASLprep leaves such a string unchanged. */
export function isPrintableAscii(value: string): boolean {
  return /^[\x20-\x7e]+$/.test(value)
}

interface ScramKeys {
  storedKey: Buffer
  serverKey: Buffer
}

/** StoredKey and ServerKey for a password, a salt and an iteration count (RFC 5802). */
function scramKeys(
  password: string,
  salt: Buffer,
  iterations: number
): ScramKeys {
  if (!isPrintableAscii(password)) {
    throw new Error('a password must be non-empty printable ASCII')
  }
  if (!Number.isSafeInteger(iterations) || iterations < 1) {
    throw new Error('the iteration count must be a positive integer')
  }
  const saltedPassword = crypto.pbkdf2Sync(
    Buffer.from(password, 'utf8'),
    salt,
    iterations,
    32,
    'sha256'
  )
  const clientKey = crypto
    .createHmac('sha256', saltedPassword)
    .update('Client Key')
    .digest()
  return {
    storedKey: crypto.createHash('sha256').update(clientKey).digest(),
    serverKey: crypto
      .createHmac('sha256', saltedPassword)
      .update('Server Key')
      .digest(),
  }
}

/**
 * The SCRAM-SHA-256 verifier Postgres stores for a password (RFC 5802 / RFC 7677):
 * `SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>`, all base64.
 * Computed client-side so that the clear password never appears in SQL text.
 */
export function scramSha256Verifier(
  password: string,
  salt: Buffer = crypto.randomBytes(16),
  iterations: number = DEFAULT_SCRAM_ITERATIONS
): string {
  const { storedKey, serverKey } = scramKeys(password, salt, iterations)
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`
}

/** The parts of a stored SCRAM-SHA-256 verifier. */
export interface ScramVerifier {
  iterations: number
  salt: Buffer
  storedKey: Buffer
  serverKey: Buffer
}

const VERIFIER =
  /^SCRAM-SHA-256\$([0-9]{1,10}):([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+):([A-Za-z0-9+/=]+)$/

/** Decode strict base64: the value must be exactly what Buffer would encode it back to. */
function strictBase64(value: string): Buffer | undefined {
  const decoded = Buffer.from(value, 'base64')
  return decoded.length > 0 && decoded.toString('base64') === value
    ? decoded
    : undefined
}

/**
 * Parse a stored `SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>` string. Returns
 * undefined for anything else: another format (md5, a clear password), a malformed field, an
 * iteration count below 1, or a key that is not 32 bytes.
 */
export function parseScramVerifier(stored: string): ScramVerifier | undefined {
  const match = VERIFIER.exec(stored)
  if (!match) return undefined
  const iterations = Number(match[1])
  const salt = strictBase64(match[2])
  const storedKey = strictBase64(match[3])
  const serverKey = strictBase64(match[4])
  if (iterations < 1 || !salt || !storedKey || !serverKey) return undefined
  if (storedKey.length !== 32 || serverKey.length !== 32) return undefined
  return { iterations, salt, storedKey, serverKey }
}

/** How a stored password (`pg_authid.rolpassword`) compares with a candidate password. */
export type StoredPasswordComparison =
  | { kind: 'match' }
  | { kind: 'different' }
  /** No password is stored (NULL). */
  | { kind: 'none' }
  /** The stored value is not a SCRAM-SHA-256 verifier (md5 included). */
  | { kind: 'not-scram' }
  /** A SCRAM-SHA-256 verifier with more than MAX_SCRAM_ITERATIONS iterations; never hashed. */
  | { kind: 'above-cap'; iterations: number }

/**
 * Compare a stored password with a candidate, without changing anything and without sending
 * either anywhere. A verifier above MAX_SCRAM_ITERATIONS is reported before any hashing. Both
 * keys are compared in constant time.
 */
export function compareStoredPassword(
  stored: string | null,
  password: string
): StoredPasswordComparison {
  if (stored === null) return { kind: 'none' }
  const verifier = parseScramVerifier(stored)
  if (!verifier) return { kind: 'not-scram' }
  if (verifier.iterations > MAX_SCRAM_ITERATIONS) {
    return { kind: 'above-cap', iterations: verifier.iterations }
  }
  const candidate = scramKeys(password, verifier.salt, verifier.iterations)
  const storedKeyMatches = crypto.timingSafeEqual(
    candidate.storedKey,
    verifier.storedKey
  )
  const serverKeyMatches = crypto.timingSafeEqual(
    candidate.serverKey,
    verifier.serverKey
  )
  return storedKeyMatches && serverKeyMatches
    ? { kind: 'match' }
    : { kind: 'different' }
}
