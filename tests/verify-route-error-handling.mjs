import assert from 'node:assert/strict'
import Fastify from 'fastify'
import router from '../src/router.mjs'
import { securityFixture } from './securityFixture.mjs'

const app = Fastify()
const fixture = await securityFixture(app)
const headers = await fixture.create('delete', 'bulk-delete')
let fail = false
let completed
const deletion = async deletedCount => {
  await new Promise(resolve => setTimeout(resolve, 20))
  if (fail) throw new Error('private DB error')
  completed = deletedCount
  return { deletedCount }
}
app.decorate('config', { BASE_URL: '/test', CSR_BULK_DELETE_ENABLED: 'true' })
app.decorate('CSR', {
  find: async () => [{ _id: 'test1' }, { _id: 'test2' }],
  countDocuments: async () => 1,
  deleteOne: () => deletion(1),
  deleteMany: () => deletion(2)
})
app.register(router)
const remove = (path, extra = {}) => app.inject({
  method: 'DELETE', url: '/test/csrqry/' + path, headers: { ...headers, ...extra }
})
try {
  const emptyShip = await remove('start/2026-01-01?ship=&end=2026-01-02')
  assert.equal(emptyShip.statusCode, 400)
  for (const path of ['TESTSHIP/TEST001', 'start', 'updated']) {
    const single = path.includes('/')
    const url = single ? path : path + '/2026-01-01?ship=TESTSHIP&end=2026-01-02'
    for (fail of [false, true]) {
      completed = null
      const confirmation = single ? {} : { 'x-csr-confirm': (await remove(url)).json().confirmation }
      const res = await remove(url, confirmation)
      if (fail) {
        assert.equal(res.statusCode, 500)
        assert.deepEqual(res.json(), { Error: 'Internal server error' })
      } else {
        assert.equal(res.statusCode, 204)
        assert.equal(completed, single ? 1 : 2, 'wait for deletion')
      }
    }
  }
} finally {
  await app.close()
  await fixture.cleanup()
}
console.log('DELETE route error-handling verification passed')
