import {
  createCipheriv,
  createDecipheriv,
  createPrivateKey,
  createPublicKey,
  diffieHellman,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
} from 'node:crypto'

// One sealed article: the sender's one-time X25519 key, a nonce, then AES-256-GCM output.
// The key is HKDF-SHA256 of the shared secret, salted with both public keys.
const INFO = 'devot-grok-inbox-v1'
const SPKI = Buffer.from('302a300506032b656e032100', 'hex')
const PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex')

const isSealKey = (value) =>
  typeof value === 'string' &&
  /^[\w-]{43}$/.test(value) &&
  Buffer.from(value, 'base64url').length === 32

const publicKey = (raw) =>
  createPublicKey({
    key: Buffer.concat([SPKI, raw]),
    format: 'der',
    type: 'spki',
  })
const rawPublic = (key) => key.export({ format: 'der', type: 'spki' }).subarray(SPKI.length)

function agree(privateKey, raw) {
  try {
    return diffieHellman({ privateKey, publicKey: publicKey(raw) })
  } catch {
    throw new Error('E_SEAL_KEY')
  }
}

function derive(secret, sender, recipient) {
  if (secret.every((b) => b === 0)) throw new Error('E_SEAL_KEY')
  return Buffer.from(hkdfSync('sha256', secret, Buffer.concat([sender, recipient]), INFO, 32))
}

export function seal(recipientKey, plaintext) {
  if (!isSealKey(recipientKey)) throw new Error('E_SEAL_KEY')
  const recipient = Buffer.from(recipientKey, 'base64url')
  const pair = generateKeyPairSync('x25519')
  const sender = rawPublic(pair.publicKey)
  const key = derive(agree(pair.privateKey, recipient), sender, recipient)
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from(INFO))
  const body = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  return Buffer.concat([sender, nonce, body]).toString('base64url')
}

/** A well-formed key can still be a low-order point that no article could be sealed to. */
export function usableSealKey(value) {
  try {
    seal(value, '')
    return true
  } catch {
    return false
  }
}

/** The Mac opens sealed articles in Rust; this mirror serves tests. */
export function open(secretKey, sealed) {
  const secret = Buffer.from(secretKey, 'base64url')
  const privateKey = createPrivateKey({
    key: Buffer.concat([PKCS8, secret]),
    format: 'der',
    type: 'pkcs8',
  })
  const recipient = rawPublic(createPublicKey(privateKey))
  const data = Buffer.from(sealed, 'base64url')
  const sender = data.subarray(0, 32)
  const key = derive(agree(privateKey, sender), sender, recipient)
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(32, 44))
  decipher.setAAD(Buffer.from(INFO))
  decipher.setAuthTag(data.subarray(-16))
  try {
    return Buffer.concat([decipher.update(data.subarray(44, -16)), decipher.final()]).toString(
      'utf8',
    )
  } catch {
    throw new Error('E_SEAL_OPEN')
  }
}

export function sealKeys() {
  const pair = generateKeyPairSync('x25519')
  return {
    secret: pair.privateKey
      .export({ format: 'der', type: 'pkcs8' })
      .subarray(PKCS8.length)
      .toString('base64url'),
    public: rawPublic(pair.publicKey).toString('base64url'),
  }
}
