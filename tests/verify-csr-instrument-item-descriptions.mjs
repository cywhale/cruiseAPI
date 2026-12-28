import assert from 'node:assert/strict'
import fs from 'node:fs'
import Fastify from 'fastify'
import mongoose from 'mongoose'
import csrSchema from '../src/models/csrSchema.mjs'
import xmlHandler from '../src/plugins/xmlHandler.mjs'

const xmlPath = new URL('../data/新海研3號_0317T_CSR_20260601_051120.xml', import.meta.url)
const xmlBuffer = fs.readFileSync(xmlPath)

const fastify = Fastify({ logger: false })
await fastify.register(xmlHandler)

const part = {
  filename: '新海研3號_0317T_CSR_20260601_051120.xml',
  async toBuffer () {
    return xmlBuffer
  }
}

await fastify.onFile(part)

const data = part.value

assert.ok(data, 'Parsed upload payload should exist')

assert.equal(data.ShipboardInstrument.items.length, 18, 'ShipboardInstrument item count mismatch')
assert.equal(data.NonshipboardInstrument.items.length, 16, 'NonshipboardInstrument item count mismatch')

const em712 = data.ShipboardInstrument.items.find((item) => item.key === 'em712')
assert.deepEqual(
  em712,
  {
    key: 'em712',
    value: '多音束聲納探深系統 (EM712)',
    checkValue: '異常',
    malfunctionDescription: 'xzvx',
    processingDescription: 'xzvsd'
  },
  'Shipboard per-item descriptions should be normalized'
)

const lisstHolo = data.NonshipboardInstrument.items.find((item) => item.key === 'lisst_holo')
assert.deepEqual(
  lisstHolo,
  {
    key: 'lisst_holo',
    value: 'LISST Holo',
    checkValue: '異常',
    malfunctionDescription: 'xvxcvxzcv'
  },
  'Nonshipboard per-item descriptions should be normalized'
)

const modelName = `csr_item_descriptions_${Date.now()}`
const CSRValidation = mongoose.model(modelName, csrSchema)
const doc = new CSRValidation(data)

await doc.validate()

mongoose.deleteModel(modelName)
await fastify.close()

console.log('CSR instrument item descriptions verification passed.')
