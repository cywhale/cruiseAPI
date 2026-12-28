'use strict'
import Fastify from 'fastify'
import Env from '@fastify/env'
import S from 'fluent-json-schema'
import Swagger from '@fastify/swagger'
import SwaggerUI from '@fastify/swagger-ui'
import { readFileSync } from 'fs'
import { join } from 'desm'
import srvapp from './srvapp.mjs'
import apiConf, { uiConf }  from './module/swagger_config.mjs'

const logFatalProcessError = (eventName, err) => {
  const detail = err instanceof Error ? err.stack : err
  console.error(JSON.stringify({
    level: 'fatal',
    event: eventName,
    time: new Date().toISOString(),
    error: String(detail)
  }))
}

process.on('uncaughtException', (err) => {
  logFatalProcessError('uncaughtException', err)
  process.exit(1)
})

process.on('unhandledRejection', (reason) => {
  logFatalProcessError('unhandledRejection', reason)
  process.exit(1)
})

process.on('warning', (warning) => {
  console.error(JSON.stringify({
    level: 'warning',
    event: warning.name,
    time: new Date().toISOString(),
    message: warning.message,
    stack: warning.stack
  }))
})

const configSecServ = async (certDir='../config') => {
  const readCertFile = (filename) => {
    return readFileSync(join(import.meta.url, certDir, filename))
  }
  const [key, cert] = await Promise.all(
    [readCertFile('privkey.pem'), readCertFile('fullchain.pem')])
  return { key, cert, allowHTTP1: true }
}

const startServer = async () => {
  const PORT = Number.parseInt(process.env.PORT ?? '3010', 10)
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error(`Invalid PORT: ${process.env.PORT}`)
  }

  const {key, cert, allowHTTP1} = await configSecServ()
  const fastify = Fastify({
      http2: true,
      trustProxy: false,
      https: {key, cert, allowHTTP1},
      requestTimeout: 5000,
      disableRequestLogging: true,
      logger: {
        redact: ['req.headers.authorization', 'headers.authorization', 'req.url', 'req.body'],
        serializers: {
          req: req => ({ method: req.method, route: req.routeOptions?.url }),
          err: err => ({ type: err.name, code: err.code })
        }
      },
      ajv: {
        customOptions: {
          coerceTypes: 'array'
        }
      }
  })

  fastify.register(Env, {
    dotenv: {
      path: join(import.meta.url, '../config', '.env'),
    },
    schema: S.object()
      .prop('COOKIE_SECRET', S.string().required())
      .prop('BASE_URL', S.string().required())
      .prop('MONGO_CONNECT', S.string().required())
      .prop('SQLSERVER', S.string().required())
      .prop('SQLPORT', S.integer().required())
      .prop('SHIPDB', S.string().required())
      .prop('SHIPUSER', S.string().required())
      .prop('SHIPPASS', S.string().required())
      .prop('TABLE_NOR1', S.string().required())
      .prop('TABLE_NOR2', S.string().required())
      .prop('TABLE_NOR3', S.string().required())
      .prop('CSR_BULK_DELETE_ENABLED', S.string().enum(['true', 'false']).default('false'))
      .prop('CSR_CORS_ORIGINS', S.string())
      .prop('TABLE_LGD', S.string().required())
      .valueOf()
  })

  fastify.addHook('onResponse', async (req, reply) => {
    req.log.info({ method: req.method, route: req.routeOptions.url, status: reply.statusCode,
      peer: req.raw.socket.remoteAddress }, 'Request completed')
  })
  fastify.register(Swagger, apiConf)
  fastify.register(SwaggerUI, uiConf)
  fastify.register(srvapp)

  let shuttingDown = false
  const closeServer = async (signal) => {
    if (shuttingDown) return
    shuttingDown = true
    fastify.log.info({ signal }, 'Shutting down server')
    try {
      await fastify.close()
      fastify.log.info({ signal }, 'Server shutdown completed')
    } catch (err) {
      fastify.log.error({ err, signal }, 'Server shutdown failed')
      process.exitCode = 1
    }
  }

  process.once('SIGINT', () => void closeServer('SIGINT'))
  process.once('SIGTERM', () => void closeServer('SIGTERM'))

  const address = await fastify.listen({ port: PORT })
  fastify.log.info(`server listening on ${address}`)
  return fastify
}

try {
  await startServer()
} catch (err) {
  logFatalProcessError('startupError', err)
  process.exit(1)
}

