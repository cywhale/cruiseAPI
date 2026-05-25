import assert from 'node:assert/strict'
import fs from 'node:fs'
import Fastify from 'fastify'
import xmlHandler from '../src/plugins/xmlHandler.mjs'
import { writeCSRRecords } from '../src/module/csrUploadWriter.mjs'

const xmlPath = new URL('../data/新海研3號_0205_CSR_20240413_101857.xml', import.meta.url)
const xmlBuffer = fs.readFileSync(xmlPath)

const fastify = Fastify({ logger: false })
await fastify.register(xmlHandler)

const part = {
  filename: '新海研3號_0205_CSR_20240413_101857.xml',
  async toBuffer () {
    return xmlBuffer
  }
}

await fastify.onFile(part)

assert.ok(part.value, 'Parsed upload payload should exist')
assert.equal(
  Object.hasOwn(part.value, 'Biology'),
  false,
  'Empty <Biology/> should not be present in the parsed replacement document'
)

const calls = []
const CSR = {
  async findOne () {
    return {
      CruiseBasicData: part.value.CruiseBasicData,
      Biology: {
        Equipment: ['old copied value']
      }
    }
  },
  async replaceOne (query, replacement, options) {
    calls.push({ method: 'replaceOne', query, replacement, options })
  },
  async updateOne () {
    calls.push({ method: 'updateOne' })
  },
  async create () {
    calls.push({ method: 'create' })
  }
}

const result = await writeCSRRecords(CSR, part.value, 'overwrite')

assert.equal(result.code, 201, 'overwrite should keep accepted upload status')
assert.equal(calls.length, 1, 'overwrite should issue exactly one database write')
assert.equal(calls[0].method, 'replaceOne', 'overwrite must use replaceOne to clear missing old fields')
assert.equal(calls[0].options.upsert, true, 'overwrite replacement should keep upsert behavior')
assert.equal(
  Object.hasOwn(calls[0].replacement, 'Biology'),
  false,
  'Replacement document should not contain Biology when XML had <Biology/>'
)

await fastify.close()

console.log('CSR overwrite replacement verification passed.')
