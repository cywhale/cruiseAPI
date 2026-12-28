import fp from 'fastify-plugin'
import csrSchema from '../models/csrSchema.mjs'

const modelConnect = async (fastify, options) => {
  const conn = fastify.mongo.connection
  const CSR = conn.models.csr ?? conn.model('csr', csrSchema, 'csr')
  fastify.decorate('CSR', CSR)
}

export default fp(modelConnect, {
  name: 'modelConnect',
  dependencies: ['mongoConnector']
})
