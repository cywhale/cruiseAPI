import AutoLoad from '@fastify/autoload'
import Cors from '@fastify/cors'
import Static from '@fastify/static'
import { join } from 'desm'
import router from './router.mjs'

export default async function (fastify, opts) {
  fastify.decorate('conf', {
    timestamp: new Date().toISOString()
  })

//for SHIP SQLSERVER 202211
  fastify.register(import('./module/knexconn.mjs'), {
    knexName: 'shipdb',
    knexOptions: {
      client: 'mssql',
      connection: {
        host: fastify.config.SQLSERVER,
        user: fastify.config.SHIPUSER,
        password: fastify.config.SHIPPASS,
        database: fastify.config.SHIPDB,
        port: fastify.config.SQLPORT,
        options: {
          cancelTimeout: 10000,
          requestTimeout: 20000,
          connectTimeout: 10000,
          encrypt: false,
          trustServerCertificate: true,
          multipleStatements: true,
          validateBulkLoadParameters: false
        }
      },
      pool: {
        max: 5,
        min: 0
      }
    }
  })

  fastify.register(async function shipDatabaseProbe (instance) {
    try {
      instance.log.info({ actor: 'Knex' }, 'Testing SHIP MSSQL connection')
      const data = await instance.shipdb.raw(
        'SELECT TOP 1 lon as "longitude", lat as "latitude", ctime as "ctime"' +
        ` From ${instance.config.TABLE_NOR1}`
      )
      instance.log.info({ actor: 'Knex', rows: data.length }, 'SHIP MSSQL connection test succeeded')
    } catch (err) {
      instance.log.error(
        { actor: 'Knex', err },
        'SHIP MSSQL connection test failed; vessel routes remain available for retry'
      )
    }
  })

  fastify.register(AutoLoad, {
    dir: join(import.meta.url, 'plugins'),
    options: Object.assign({ url: fastify.config.MONGO_CONNECT }, opts)
  })

  const origins = fastify.config.CSR_CORS_ORIGINS?.split(',').map(x => x.trim()).filter(Boolean)
  fastify.register(Cors, {
    origin: origins ?? [
      'https://api.odb.ntu.edu.tw', 'https://cruise.oc.ntu.edu.tw',
      'https://odbview.oc.ntu.edu.tw', 'https://service.oc.ntu.edu.tw'
    ],
    credentials: false,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Requested-With', 'Range', 'X-CSR-Confirm'],
    exposedHeaders: ['Content-Range'],
    maxAge: 600
  })

  fastify.register(Static, {
    root: join(import.meta.url, '..', 'public'),
    prefix: `${fastify.config.BASE_URL}/form`,
  })

  fastify.register(router)
}
