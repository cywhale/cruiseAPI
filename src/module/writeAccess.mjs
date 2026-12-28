import { appendFile, mkdir, readdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { authenticate, defaultFile } from './tokens.mjs'
import { requestSource } from './requestLog.mjs'
import { checkQuery } from './csrQuery.mjs'

const auditPath = fileURLToPath(new URL('../../logs/audit/', import.meta.url))
let cleanedDay
const audit = async (app, req, event, status) => {
  const dir = app.csrAuditPath ?? auditPath
  const time = new Date().toISOString()
  const day = time.slice(0, 10)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const line = {
    time, event, status, requestId: req.id, ...requestSource(req),
    action: req.csrAction, user: req.actor?.user, tokenId: req.actor?.id,
    target: req.auditTarget
  }
  await appendFile(join(dir, 'csr-audit-' + day + '.jsonl'), JSON.stringify(line) + '\n', { mode: 0o600 })
  if (cleanedDay !== day) {
    cleanedDay = day
    const cutoff = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 10)
    for (const name of await readdir(dir)) {
      const match = /^csr-audit-(\d{4}-\d\d-\d\d)\.jsonl$/.exec(name)
      if (match && match[1] < cutoff) await unlink(join(dir, name))
    }
  }
}

const authenticateRequest = async (app, req, reply, scope) => {
  let actor
  try {
    actor = await authenticate(app.csrTokenFile ?? defaultFile, req.headers.authorization)
  } catch {
    req.log.warn('CSR token store unavailable')
  }
  if (!actor) {
    reply.header('WWW-Authenticate', 'Bearer').code(401).send({ Error: 'Unauthorized' })
    return false
  }
  req.actor = actor
  const mode = req.csrUpload?.mode
  if ((mode && mode !== 'stop' && !actor.scopes.includes(mode)) ||
      !actor.scopes.includes(scope) || (scope === 'bulk-delete' && app.config?.CSR_BULK_DELETE_ENABLED !== 'true')) {
    reply.code(403).send({ Error: 'Forbidden' })
    return false
  }
  return true
}

export const protectedWrite = (app, scope, schema, handler, prepare) => ({
  ...(prepare && { preValidation: prepare }),
  schema: { ...schema, security: [{ Bearer: [] }] },
  async onRequest (req, reply) {
    req.csrAction = scope
    if (!await authenticateRequest(app, req, reply, scope)) return reply
    checkQuery(req, scope === 'bulk-delete' ? ['ship', 'end'] : [])
  },
  async onResponse (req, reply) {
    try {
      await audit(app, req, 'response', reply.statusCode)
    } catch {
      req.log.error('CSR audit write failed')
    }
  },
  async handler (req, reply) {
    await app.serializeCSRWrite(async () => {
      if (!await authenticateRequest(app, req, reply, scope)) return
      const record = async target => {
        req.auditTarget = target
        await audit(app, req, 'attempt')
      }
      let status = 500
      try {
        await handler(req, reply, record)
        status = reply.statusCode
      } catch (err) {
        status = publicError(err).status
        throw err
      } finally {
        // HTTP onResponse may not run if the client has already disconnected.
        if (req.auditTarget) {
          try {
            await audit(app, req, 'result', status)
          } catch {
            req.log.error('CSR result audit failed')
          }
        }
      }
    })
    return reply
  }
})

const publicError = err => {
  const status = err.statusCode
  if (Number.isInteger(status) && status >= 400 && status < 500) {
    return { status, message: status === 413 ? 'Payload too large' : 'Invalid request' }
  }
  if (err.name === 'ValidationError' || err.name === 'CastError') {
    return { status: 400, message: 'Invalid CSR data' }
  }
  if (err.code === 11000) return { status: 409, message: 'Duplicate record' }
  return { status: 500, message: 'Internal server error' }
}

export const handleError = (err, req, reply) => {
  const { status, message } = publicError(err)
  if (status === 500) req.log.error({ type: err.name, code: err.code }, 'CSR request failed')
  return reply.code(status).send({ Error: message })
}
