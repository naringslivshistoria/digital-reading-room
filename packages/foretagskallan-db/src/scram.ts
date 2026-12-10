import crypto from 'node:crypto'

const ITERATIONS = 4096

/** True for a non-empty string of printable ASCII (0x20–0x7E). SASLprep leaves such a string unchanged. */
export function isPrintableAscii(value: string): boolean {
  return /^[\x20-\x7e]+$/.test(value)
}

/**
 * The SCRAM-SHA-256 verifier Postgres stores for a password (RFC 5802 / RFC 7677):
 * `SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>`, all base64.
 * Computed client-side so that the clear password never appears in SQL text.
 */
export function scramSha256Verifier(
  password: string,
  salt: Buffer = crypto.randomBytes(16)
): string {
  if (!isPrintableAscii(password)) {
    throw new Error('a password must be non-empty printable ASCII')
  }
  const saltedPassword = crypto.pbkdf2Sync(
    Buffer.from(password, 'utf8'),
    salt,
    ITERATIONS,
    32,
    'sha256'
  )
  const clientKey = crypto
    .createHmac('sha256', saltedPassword)
    .update('Client Key')
    .digest()
  const storedKey = crypto.createHash('sha256').update(clientKey).digest()
  const serverKey = crypto
    .createHmac('sha256', saltedPassword)
    .update('Server Key')
    .digest()
  return `SCRAM-SHA-256$${ITERATIONS}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`
}
