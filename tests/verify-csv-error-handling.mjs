import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import Fastify from 'fastify'

const testTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cruise-csv-test-'))
process.env.TMPDIR = testTmpDir

const [{ default: convertCSV }, { default: csrqry }] = await Promise.all([
  import('../src/plugins/convertCSV.mjs'),
  import('../src/routes/csrqry.mjs')
])

const waitForCleanup = () => new Promise((resolve) => setTimeout(resolve, 20))
const baseRecord = {
  CruiseBasicData: {
    ShipName: 'NOR1',
    CruiseID: 'CSV-TEST',
    StartDate: new Date('2026-01-01T00:00:00.000Z'),
    EndDate: new Date('2026-01-01T01:00:00.000Z'),
    ProjectType: []
  },
  Participants: {
    Department: [],
    Name: []
  }
}

let rows = [baseRecord]
const app = Fastify({ logger: false })
app.decorate('CSR', {
  find: async () => rows
})
await app.register(convertCSV)
await app.register(csrqry, { prefix: '/csrqry' })
await app.ready()

const success = await app.inject({
  method: 'GET',
  url: '/csrqry?ship=NOR1&format=csv'
})
assert.equal(success.statusCode, 200)
assert.match(success.body, /ShipName/)
await waitForCleanup()
assert.deepEqual(fs.readdirSync(testTmpDir), [], 'successful CSV response must remove its temporary file')

rows = [{
  ...baseRecord,
  CruiseBasicData: {
    ...baseRecord.CruiseBasicData,
    ProjectType: [{
      toString () {
        throw new Error('CSV field conversion failed')
      }
    }]
  }
}]

const failure = await app.inject({
  method: 'GET',
  url: '/csrqry?ship=NOR1&format=csv'
})
assert.equal(failure.statusCode, 500)
assert.deepEqual(failure.json(), { Error: 'CSV generation failed' })
await waitForCleanup()
assert.deepEqual(fs.readdirSync(testTmpDir), [], 'failed CSV response must remove its temporary file')

await app.close()
fs.rmSync(testTmpDir, { recursive: true })
console.log('CSV resource and error-handling verification passed')
