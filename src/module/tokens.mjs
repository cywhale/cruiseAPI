import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { constants } from 'node:fs'
import { open, rename, unlink } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

export const defaultFile = fileURLToPath(new URL('../../config/access-tokens.json', import.meta.url))
const scopes = ['upload', 'overwrite', 'append', 'patch', 'delete', 'bulk-delete']
const hash = token => createHash('sha256').update(token).digest()
const day = 86400000
const taipei = 8 * 3600000

const validUser = user => typeof user === 'string' && /^[\w.-]{1,64}$/.test(user)
const validScopes = values => Array.isArray(values) && values.length > 0 &&
  values.every(value => scopes.includes(value)) && new Set(values).size === values.length

export const readTokens = async file => {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || (stat.mode & 0o077) || stat.uid !== process.getuid()) {
      throw new Error('Token store must be private and owned by the service user')
    }
    const records = JSON.parse(await handle.readFile('utf8'))
    if (!Array.isArray(records) || !records.every(r =>
      r && typeof r.id === 'string' && /^tk_[a-f0-9]{16}$/.test(r.id) &&
      validUser(r.user) && validScopes(r.scopes) && typeof r.revoked === 'boolean' &&
      typeof r.tokenHash === 'string' && /^[a-f0-9]{64}$/.test(r.tokenHash) &&
      Number.isSafeInteger(r.createdAt) && Number.isSafeInteger(r.expiresAt) &&
      r.createdAt < r.expiresAt && r.expiresAt - r.createdAt <= 180 * day
    ) || new Set(records.map(r => r.tokenHash)).size !== records.length ||
      new Set(records.map(r => r.id)).size !== records.length) throw new Error('Invalid token store')
    return records
  } finally {
    await handle.close()
  }
}

export const authenticate = async (file, header) => {
  const match = /^Bearer (csr_[a-zA-Z0-9_-]{43})$/i.exec(header ?? '')
  if (!match) return null
  const candidate = hash(match[1])
  const records = await readTokens(file)
  const now = Date.now()
  const record = records.find(r => timingSafeEqual(Buffer.from(r.tokenHash, 'hex'), candidate))
  if (!record || record.revoked || record.createdAt > now || record.expiresAt <= now) return null
  const { id, user, scopes } = record
  return { id, user, scopes }
}

export const issue = (user, permissions, ttl, now = Date.now()) => {
  if (!validUser(user) || !validScopes(permissions)) throw new Error('Invalid user or scope')
  const uploadOnly = permissions.every(p => ['upload', 'overwrite', 'append'].includes(p))
  if (permissions.some(p => ['overwrite', 'append'].includes(p)) && !permissions.includes('upload')) {
    throw new Error('Missing upload scope')
  }
  const midnight = (Math.floor((now + taipei) / day) + 1) * day - taipei
  let expiresAt = midnight
  if (ttl !== undefined) {
    const duration = /^([1-9]\d{0,4})(m|h|d)$/.exec(ttl)
    if (!duration) throw new Error('Invalid TTL')
    const ms = Number(duration[1]) * { m: 60000, h: 3600000, d: day }[duration[2]]
    if (ms > 180 * day) throw new Error('TTL too long')
    expiresAt = uploadOnly ? now + ms : Math.min(midnight, now + ms)
  }
  const token = 'csr_' + randomBytes(32).toString('base64url')
  const record = {
    id: 'tk_' + randomBytes(8).toString('hex'),
    user, scopes: permissions, tokenHash: hash(token).toString('hex'),
    createdAt: now, expiresAt, revoked: false
  }
  return { record, token }
}

// Writers fail closed on contention. Readers always see a complete generation.
export const updateTokens = async (file, edit) => {
  const lock = file + '.lock'
  const handle = await open(lock, 'wx', 0o600)
  let committed = false
  try {
    let records
    try {
      records = await readTokens(file)
    } catch (err) {
      if (err.code !== 'ENOENT') throw err
      records = []
    }
    edit(records)
    await handle.writeFile(JSON.stringify(records, null, 2) + '\n')
    await handle.sync()
    await rename(lock, file)
    committed = true
  } finally {
    await handle.close()
    if (!committed) await unlink(lock)
  }
}
