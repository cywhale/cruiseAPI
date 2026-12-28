import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import Fastify from 'fastify'
import swagger from '@fastify/swagger'
import swaggerUI from '@fastify/swagger-ui'
import mongoose from 'mongoose'
import apiConf, { uiConf } from '../src/module/swagger_config.mjs'
import router from '../src/router.mjs'
import xmlHandler from '../src/plugins/xmlHandler.mjs'
import csv from '../src/plugins/convertCSV.mjs'
import schema from '../src/models/csrSchema.mjs'
import { authenticate, issue, updateTokens } from '../src/module/tokens.mjs'
import { registerRequestLogging, requestSource } from '../src/module/requestLog.mjs'
import { securityFixture } from './securityFixture.mjs'

const requestLogs = []
const app = Fastify({
  disableRequestLogging: true,
  logger: { stream: { write: line => requestLogs.push(JSON.parse(line)) } }
})
registerRequestLogging(app)
app.get('/released-socket', async req => {
  req.raw.socket.remoteAddress = undefined
  return {}
})
const fixture = await securityFixture(app)
const basic = {
  ShipName: 'TESTSHIP', CruiseID: 'TEST001', LeaderName: 'Test Name', PlanName: 'Test (I)',
  StartDate: '2026-01-01T00:00:00.000Z', EndDate: '2026-01-02T00:00:00.000Z'
}
const doc = { CruiseBasicData: basic }
let queryRows = [doc]
let failure
let reads = 0, writes = 0, parsed = 0, count = 1, collision = false, findArgs
const TestModel = mongoose.model('TestCSR', schema)
app.decorate('config', { BASE_URL: '/test' })
function MockCSR (record) { return new TestModel(record) }
app.decorate('CSR', Object.assign(MockCSR, {
  async find (...args) { reads++; findArgs = args; return queryRows },
  async countDocuments () { reads++; return count },
  async exists () { reads++; return collision },
  async findOne () { reads++; return collision ? doc : null },
  async create () { writes++ },
  async replaceOne () { writes++ },
  async findOneAndUpdate (q, update, opts) {
    assert.equal(opts.runValidators, true)
    if (failure) throw failure
    writes++
    return doc
  },
  async deleteOne () { writes++; return { deletedCount: count } }
}))
await app.register(swagger, apiConf)
await app.register(swaggerUI, uiConf)
await app.register(xmlHandler)
let revokeDuringUpload = false
const parse = app.onFile
app.onFile = async part => {
  parsed++
  await parse(part)
  if (revokeDuringUpload) await updateTokens(fixture.file, rows => { rows.at(-1).revoked = true })
}
await app.register(csv)
await app.register(router)
await app.ready()
const base = '/csrqry/TESTSHIP/TEST001'
const bulk = '/csrqry/start/2026-01-01?ship=TESTSHIP&end=2026-01-02'
const upload = '/data/upload'
const call = async (expected, method, path, headers = {}, payload) => {
  const res = await app.inject({ method, url: '/test' + path, headers, payload })
  assert.equal(res.statusCode, expected, method + ' ' + path + ' ' + res.body.slice(0, 160))
  return res
}
const send = (code, headers, mode = 'stop', content = JSON.stringify(doc), ext = 'json') =>
  call(code, 'POST', upload, { ...headers, 'content-type': 'multipart/form-data; boundary=testcsr' },
    '--testcsr\r\nContent-Disposition: form-data; name="data"; filename="report.' + ext +
    '"\r\nContent-Type: application/octet-stream\r\n\r\n' + content +
    '\r\n--testcsr\r\nContent-Disposition: form-data; name="mode"\r\n\r\n' + mode + '\r\n--testcsr--\r\n')

try {
  const released = await app.inject({ url: '/released-socket', remoteAddress: '203.0.113.42' })
  assert.equal(released.statusCode, 200)
  assert.equal(requestLogs.find(r => r.route === '/released-socket').peer, '203.0.113.42')
  const ui = await app.inject({ url: '/cruise/' })
  assert.equal(ui.statusCode, 200)
  assert.match(ui.body, /swagger-initializer\.js/)
  const policy = ui.headers['content-security-policy']
  assert.match(policy, /default-src 'self'/)
  assert.match(policy, /connect-src 'self'/)
  assert.doesNotMatch(policy, /upgrade-insecure-requests/)
  const spec = app.swagger()
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  for (const proto of ['http', 'https']) {
    const res = await app.inject({
      url: '/cruise/json',
      headers: { 'x-forwarded-proto': proto, 'x-forwarded-host': 'ignored.invalid' }
    })
    assert.equal(res.statusCode, 200)
    const doc = res.json()
    assert.equal(doc.host, undefined)
    assert.equal(doc.schemes, undefined)
    assert.equal(doc.info.version, pkg.version)
    assert.equal(doc.securityDefinitions.Bearer.name, 'Authorization')
  }
  assert.equal(spec.securityDefinitions.Bearer.name, 'Authorization')
  assert.equal(Object.values(spec.paths).flatMap(p => Object.values(p)).filter(x => x.security).length, 5)
  const form = spec.paths['/test/data/upload'].post.parameters
  assert.ok(form.some(p => p.name === 'data' && p.type === 'file' && p.in === 'formData' && p.required))
  assert.ok(form.some(p => p.name === 'mode' && p.in === 'formData'))
  const source = headers => requestSource({ raw: { socket: { remoteAddress: '127.0.0.1' } }, headers })
  assert.deepEqual(source({}), { peer: '127.0.0.1', xRealIp: null, xForwardedForUntrusted: null })
  assert.equal(source({ 'x-real-ip': 'invalid' }).xRealIp, null)
  assert.equal(source({ 'x-real-ip': '2001:db8::1' }).xRealIp, '2001:db8::1')
  assert.equal(source({ 'x-forwarded-for': 'a\r\n\t\x00\x7f\x85\u2028\u2029b' }).xForwardedForUntrusted, 'ab')
  const forwarded = '192.168.1.56, 203.0.113.9, ' + 'x'.repeat(512)
  const spoof = { 'x-forwarded-for': forwarded, 'x-real-ip': '192.168.1.56' }
  for (const [method, path] of [['PATCH', base], ['DELETE', base], ['DELETE', bulk],
    ['DELETE', bulk.replace('start', 'updated')], ['POST', upload]]) {
    await call(401, method, path, spoof)
  }
  await send(401, spoof, 'overwrite')
  const now = Date.parse('2026-01-01T15:30:00Z')
  const expired = issue('tester', ['patch'], '2h', now)
  assert.equal(expired.record.expiresAt, now + 1800000)
  assert.throws(() => issue('tester', ['patch'], '999d'))
  const old = issue('tester', ['patch'], '1h', 0)
  await updateTokens(fixture.file, rows => rows.push(old.record))
  await call(401, 'PATCH', base, { authorization: 'Bearer ' + old.token })
  const patch = await fixture.create('patch')
  const uploader = await fixture.create('upload')
  const all = await fixture.create('upload', 'overwrite', 'append', 'delete', 'bulk-delete')
  const rawToken = patch.authorization.slice('Bearer '.length)
  for (const prefix of ['', 'Bearer ', 'Bearer', 'bearer   BEARER', 'BearerBearer ', ' Bearer   Bearer   ']) {
    for (const key of ['Authorization', 'authorization']) {
      const request = { headers: { [key]: prefix + rawToken + ' ' } }
      assert.equal(uiConf.uiConfig.requestInterceptor(request).headers[key], patch.authorization)
    }
  }
  assert.deepEqual(uiConf.uiConfig.requestInterceptor({ headers: {} }).headers, {})
  const otherAuth = { headers: { Authorization: 'Basic example' } }
  assert.equal(uiConf.uiConfig.requestInterceptor(otherAuth).headers.Authorization, 'Basic example')
  await call(401, 'PATCH', base, { authorization: rawToken })
  await call(401, 'PATCH', base, { authorization: 'Bearer ' + patch.authorization })
  await call(403, 'DELETE', base, patch)
  await call(403, 'DELETE', bulk, all)
  await call(403, 'PATCH', base, uploader)
  await send(403, patch)
  assert.equal(parsed, 0)
  await send(403, uploader, 'overwrite')
  await send(403, uploader, 'append')
  revokeDuringUpload = true
  await send(401, await fixture.create('upload'))
  revokeDuringUpload = false
  await send(400, all, 'overwrite', JSON.stringify({ ...doc, 'CruiseBasicData.CruiseID': 'TEST002' }))
  await send(400, all, 'overwrite', '{')
  await send(400, all, 'overwrite', JSON.stringify([doc, {}]))
  await call(400, 'POST', upload, all, { data: doc })
  for (const path of ['', '?ship=', '?ship=*', '?url=x', '?format=csv', '?append=Physical',
    '?ship=&crid=&leader=&user=&plan=&append=', '?ship=&crid=*&leader=*&user=*&plan=*&append=',
    '?ship=&ship=TEST', '?ship=%20&plan=Test', '?ship=TEST&item=', '?ship=TEST&start=',
    '?ship=TEST&format=', '?ship=TEST&unknown=', '/TESTSHIP/TEST001?ship=',
    '?ship=TEST&ship=TEST', '?ship[$ne]=x', '?ship=TEST|', '?crid=T00[', '?crid=a)',
    '?plan=%', '?plan=test%FF', '?ship=%00', '?start=2025-02-30', '?ship=TEST&tz=16', '?plan=****',
    '/*/*', '/TESTSHIP/TEST001?url=x', '?ship=TEST&append=wrong', '?ship=TEST&unknown=x']) {
    await call(400, 'GET', '/csrqry' + path)
  }
  for (const field of ['_id', 'createdAt', 'updatedAt', '$set', 'CruiseBasicData.ShipName',
    'CruiseBasicData', 'Participants.Name.0', '__proto__', 'constructor']) {
    await call(400, 'PATCH', base, patch, { field, value: 'test' })
  }
  const field = 'CruiseBasicData.CruiseID'
  for (const body of [{ field }, { field, value: 42 }, { field, value: { test: true } },
    { field, value: 'TEST002', extra: true }]) await call(400, 'PATCH', base, patch, body)
  assert.equal(reads + writes, 0)
  const dates = 'start=2025-01-01&end=2026-12-31'
  await call(200, 'GET', '/csrqry?' + dates)
  const dateOnly = findArgs[0]
  await call(200, 'GET', '/csrqry?ship=&crid=*&leader=*&user=*&plan=*&' + dates + '&append=')
  assert.deepEqual(findArgs[0], dateOnly)
  await call(200, 'GET', '/csrqry?ship=&crid=&leader=&user=&plan=&' + dates + '&append=&format=csv&tz=8')
  assert.deepEqual(findArgs[0], dateOnly)
  await call(200, 'GET', base)
  await call(200, 'GET', '/csrqry?ship=TESTSHIP')
  assert.equal(findArgs[2].limit, undefined)
  queryRows = Array.from({ length: 2600 }, (_, index) => ({
    CruiseBasicData: { ...basic, CruiseID: 'TEST' + index }
  }))
  const complete = await call(200, 'GET', '/csrqry?ship=TESTSHIP')
  assert.equal(complete.json().length, 2600)
  assert.equal(complete.json().at(-1).CruiseBasicData.CruiseID, 'TEST2599')
  const fullCsv = await call(200, 'GET', '/csrqry?ship=TESTSHIP&format=csv')
  assert.equal(fullCsv.body.trim().split('\n').length, 2601)
  assert.ok(fullCsv.body.includes('TEST2599'))
  queryRows = [doc]
  const search = '/csrqry?ship=TESTSHIP,T2,T3,T4,T5,T6&crid=*&user=*&leader=*&plan=*&start=2025-01-01&end=2026-12-31&append='
  const json = (await call(200, 'GET', search)).json()
  assert.equal(json[0].CruiseBasicData.LeaderName, basic.LeaderName)
  assert.deepEqual(json[0].Participants.Department, [])
  const result = await call(200, 'GET', search + '&format=csv&tz=8')
  assert.ok(result.body.includes('2026-01-01T08:00:00.000+08:00'))
  assert.ok(result.body.includes(basic.LeaderName))
  await call(200, 'GET', '/csrqry?plan=*Test%20(I)*&item=EA-640&user=Test')
  assert.equal(findArgs[0].$and.filter(x => x.$or).length, 2)
  assert.ok(findArgs[0]['CruiseBasicData.PlanName'].$in[0].test(basic.PlanName))
  const rename = { field, value: 'TEST002' }
  collision = true
  await call(409, 'PATCH', base, patch, rename)
  count = 2
  await call(409, 'PATCH', base, patch, rename)
  await call(409, 'DELETE', base, all)
  count = 0
  await call(404, 'PATCH', base, patch, rename)
  assert.equal(writes, 0)
  await call(404, 'DELETE', base, all)
  count = 1
  collision = false
  for (const [error, code] of [[{ code: 11000 }, 409], [{ name: 'ValidationError' }, 400], [{}, 500]]) {
    failure = Object.assign(new Error('private detail'), error)
    const response = await call(code, 'PATCH', base, patch, rename)
    assert.ok(!response.body.includes('private detail'))
  }
  failure = null
  await call(200, 'PATCH', base, { ...patch, ...spoof }, rename)
  await call(204, 'DELETE', base, all)
  await send(201, uploader)
  collision = true
  await send(200, uploader)
  await send(201, all, 'overwrite')
  await send(201, all, 'append')
  await send(201, all, 'overwrite', '<CruiseReport><CruiseBasicData><ShipName>TESTSHIP</ShipName><CruiseID>TEST001</CruiseID><LeaderName>Test</LeaderName><StartDate>2026-01-01 10</StartDate><EndDate>2026-01-02 10</EndDate></CruiseBasicData></CruiseReport>', 'xml')
  assert.equal(writes, 7)
  await updateTokens(fixture.file, rows => { for (const r of rows) r.revoked = true })
  await send(401, all)
  assert.equal(await authenticate(fixture.file, patch.authorization), null)
  await writeFile(fixture.file, 'invalid')
  await call(401, 'PATCH', base, patch, rename)
  assert.equal(writes, 7)
  const logs = (await Promise.all((await readdir(fixture.logs)).map(f => readFile(fixture.logs + '/' + f, 'utf8')))).join('')
  const events = logs.trim().split('\n').map(line => JSON.parse(line))
  for (const status of [401, 200]) {
    const request = requestLogs.find(r => r.method === 'PATCH' && r.status === status && r.xRealIp)
    assert.ok(request)
    const audit = events.filter(r => r.requestId === request.reqId)
    assert.deepEqual(audit.map(r => r.event).sort(), status === 401 ? ['response'] : ['attempt', 'response', 'result'])
    for (const entry of [request, ...audit]) {
      assert.equal(entry.peer, '127.0.0.1')
      assert.equal(entry.xRealIp, spoof['x-real-ip'])
      assert.equal(entry.xForwardedForUntrusted, forwarded.slice(0, 512))
    }
  }
  assert.ok(!JSON.stringify(requestLogs).includes(rawToken))
  const results = events.filter(r => r.event === 'result' && r.action === 'patch')
  assert.deepEqual(results.map(r => r.status), [409, 400, 500, 200])
  assert.ok(logs.includes('TEST002') && !logs.includes('csr_') && !logs.includes(basic.LeaderName))
} finally {
  await app.close()
  await fixture.cleanup()
}
console.log('CSR access control, queries, uploads and audit checks passed')
