import { isIP } from 'node:net'

// Diagnostic data only. Neither header establishes identity or permissions.
export const requestSource = req => {
  if (req.logSource) return req.logSource
  const realIp = req.headers['x-real-ip']
  const forwarded = req.headers['x-forwarded-for']
  return {
    peer: req.raw.socket?.remoteAddress ?? null,
    xRealIp: typeof realIp === 'string' && !realIp.includes('%') && isIP(realIp) ? realIp : null,
    xForwardedForUntrusted: typeof forwarded === 'string'
      ? forwarded.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029]/g, '').slice(0, 512)
      : null
  }
}

const logResponse = async (req, reply) => {
  req.log.info({
    method: req.method,
    route: req.routeOptions.url,
    status: reply.statusCode,
    ...requestSource(req)
  }, 'Request completed')
}

export const registerRequestLogging = app => {
  app.decorateRequest('logSource', null)
  app.addHook('onRequest', async req => {
    // HTTP/2 may release the socket before onResponse runs.
    req.logSource = requestSource(req)
  })
  app.addHook('onResponse', logResponse)
}
