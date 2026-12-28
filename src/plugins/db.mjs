import fp from 'fastify-plugin'
import mongoose from 'mongoose'

const dbConnector = async (fastify, options) => {
  let closing = false

  mongoose.connection.on('connected', () => {
    fastify.log.info({ actor: 'MongoDB' }, 'Connected')
  })
  mongoose.connection.on('disconnected', () => {
    if (closing) {
      fastify.log.info({ actor: 'MongoDB' }, 'Disconnected')
      return
    }
    fastify.log.error({ actor: 'MongoDB' }, 'Disconnected unexpectedly')
  })
  mongoose.connection.on('error', (err) => {
    fastify.log.error({ actor: 'MongoDB', err }, 'Connection error')
  })

  const db = await mongoose.connect(options.url)
  fastify.decorate('mongo', db)

  fastify.addHook('onClose', async () => {
    closing = true
    await mongoose.disconnect()
    fastify.log.info({ actor: 'MongoDB' }, 'Connection closed')
  })
}

export default fp(dbConnector, {
  name: 'mongoConnector'
})
