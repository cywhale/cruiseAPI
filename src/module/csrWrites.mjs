import { randomBytes } from 'node:crypto'
import { protectedWrite } from './writeAccess.mjs'
import { identifier, badRequest, parseDate } from './csrQuery.mjs'

const string = (v, max = 8192) => typeof v === 'string' && v.length <= max && !v.includes('\0')
const strings = v => Array.isArray(v) && v.length <= 1000 && v.every(x => string(x))
const integer = v => Number.isInteger(v) && v >= 0 && v <= 2147483647
const number = v => Number.isFinite(v) && v >= 0
const date = v => Boolean(parseDate(v))
const allowed = new Map()
const add = (section, keys, test) => {
  for (const key of keys) allowed.set(section + '.' + key, test)
}
const basic = 'CruiseBasicData'
add(basic, ['CruiseID'], v => Boolean(identifier(v)))
add(basic, ['LeaderName'], v => string(v, 256) && v.trim().length > 0)
add(basic, ['ExploreOcean', 'StartPort', 'EndPort', 'PlanName', 'Technician', 'Remark'], v => string(v))
add(basic, ['StartDate', 'EndDate'], date)
add(basic, ['DurationDays', 'DurationHours'], integer)
add(basic, ['FarestDistance', 'TotalDistance', 'FuelConsumption'], number)
add(basic, ['ProjectType'], strings)
add('Participants', ['Department', 'Name'], strings)
add('CruiseData', ['Item', 'CollectionOwner', 'Reason'], strings)
add('CruiseData', ['CollectionNum', 'ReasonChecked'], v => Array.isArray(v) && v.length <= 1000 && v.every(integer))
for (const section of ['Physical', 'Biogeochemical', 'Biology', 'Geology', 'Geophysics', 'Atmosphere', 'Other']) {
  add(section, ['Equipment', 'Summary1', 'Summary2', 'DataOwner'], strings)
}
add('ShipboardInstrument', ['MalfunctionDescription', 'ProcessingDescription'], v => string(v))
const itemKeys = ['key', 'value', 'checkValue', 'malfunctionDescription', 'processingDescription']
for (const section of ['ShipboardInstrument', 'NonshipboardInstrument']) {
  add(section, ['items'], v => Array.isArray(v) && v.length <= 1000 && v.every(item =>
    item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length > 0 &&
    Object.entries(item).every(([key, value]) => itemKeys.includes(key) && string(value))))
}

const identity = (ship, id) => ({
  'CruiseBasicData.ShipName': identifier(ship),
  'CruiseBasicData.CruiseID': identifier(id)
})

const conflict = reply => reply.code(409).send({ Error: 'Conflicting or ambiguous cruise' })
const missing = reply => reply.code(404).send({ Error: 'Cruise not found' })
const params = {
  type: 'object', required: ['ship', 'id'],
  properties: { ship: { type: 'string' }, id: { type: 'string' } }
}

export const registerWrites = app => {
  const { CSR } = app
  app.patch('/:ship/:id', protectedWrite(app, 'patch', {
    tags: ['CSR'], params,
    description: 'Change one CSR field. CruiseID can be renamed. ShipName is immutable.',
    body: {
      type: 'object', required: ['field', 'value'],
      properties: {
        field: { type: 'string', enum: [...allowed.keys()] },
        value: { description: 'JSON value matching the selected field type' }
      },
      examples: [{ field: 'CruiseBasicData.CruiseID', value: 'TEST002' }]
    }
  }, async (req, reply, audit) => {
    const { ship, id } = req.params
    const filter = identity(ship, id)
    const { field, value } = req.body
    if (Object.keys(req.body).length !== 2 || !allowed.get(field)?.(value)) badRequest()
    const count = await CSR.countDocuments(filter)
    if (!count) return missing(reply)
    if (count !== 1) return conflict(reply)
    const rename = field === 'CruiseBasicData.CruiseID'
    if (rename && id !== value && await CSR.exists(identity(ship, value))) return conflict(reply)
    await audit({ ship, id, field, ...(rename && { newId: value }) })
    const result = await CSR.findOneAndUpdate(filter, { $set: { [field]: value } },
      { new: true, runValidators: true, strict: 'throw', projection: { _id: 0, __v: 0 } })
    if (!result) return missing(reply)
    return reply.send([result])
  }))

  app.delete('/:ship/:id', protectedWrite(app, 'delete', {
    tags: ['CSR'], params, description: 'Delete one unambiguous CSR record'
  }, async (req, reply, audit) => {
    const { ship, id } = req.params
    const filter = identity(ship, id)
    if (await CSR.countDocuments(filter) > 1) return conflict(reply)
    await audit({ ship, id })
    const result = await CSR.deleteOne(filter)
    if (!result.deletedCount) return missing(reply)
    return reply.code(204).send()
  }))

  // Disabled unless explicitly enabled. One short-lived preview per token.
  const previews = new Map()
  for (const [path, dateField] of [['start', 'CruiseBasicData.StartDate'], ['updated', 'updatedAt']]) {
    app.delete('/' + path + '/:start', protectedWrite(app, 'bulk-delete', {
      tags: ['CSR'], description: 'Disabled by default. Preview up to 50 records, then confirm within 60 seconds.',
      params: { type: 'object', required: ['start'], properties: { start: { type: 'string' } } },
      querystring: {
        type: 'object', required: ['ship', 'end'],
        properties: { ship: { type: 'string' }, end: { type: 'string' } }
      },
      headers: { type: 'object', properties: { 'x-csr-confirm': { type: 'string' } } }
    }, async (req, reply, audit) => {
      const ship = identifier(req.query.ship)
      const start = parseDate(req.params.start)
      const end = parseDate(req.query.end)
      if (start > end) badRequest()
      const filter = { 'CruiseBasicData.ShipName': ship, [dateField]: { $gte: start, $lte: end } }
      const tokenId = req.actor.id
      const previous = previews.get(tokenId)
      previews.delete(tokenId)
      const rows = await CSR.find(filter, { _id: 1, updatedAt: 1 }, { sort: { _id: 1 }, limit: 51, maxTimeMS: 5000 })
      if (!rows.length) return missing(reply)
      if (rows.length > 50) return conflict(reply)
      const snapshot = JSON.stringify([filter, rows])
      const confirmation = req.headers['x-csr-confirm']
      const now = Date.now()
      if (confirmation === undefined) {
        for (const [key, entry] of previews) if (entry.until <= now) previews.delete(key)
        const nonce = randomBytes(24).toString('hex')
        previews.set(tokenId, { nonce, snapshot, until: now + 60000 })
        return reply.header('Cache-Control', 'no-store').send({ count: rows.length, confirmation: nonce })
      }
      if (!previous || previous.until <= now || previous.snapshot !== snapshot || previous.nonce !== confirmation) {
        return conflict(reply)
      }
      await audit({ ship, path, start, end, count: rows.length, ids: rows.map(r => r._id) })
      const result = await CSR.deleteMany({ ...filter, $or: rows.map(row => ({
        _id: row._id, updatedAt: row.updatedAt ?? { $exists: false }
      })) })
      if (result.deletedCount !== rows.length) {
        return reply.code(409).send({ Error: 'Changed during deletion', deletedCount: result.deletedCount })
      }
      return reply.code(204).send()
    }))
  }
}
