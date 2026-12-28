// Integration test for Linux hosts with mongod, nginx, openssl and patch.
// Only copy application code. Never inherit production config or token stores.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import http from 'node:http'
import https from 'node:https'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { issue, updateTokens } from '../src/module/tokens.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const tmp = await mkdtemp(join(tmpdir(), 'cruise-proxy-'))
const host = '127.0.0.1'
const children = new Set()
const env = { PATH: process.env.PATH, HOME: tmp }
const run = (file, args) => execFileSync(file, args, { cwd: tmp, env, stdio: 'pipe' })
const start = (file, args, vars = {}) => {
  const child = spawn(file, args, { cwd: tmp, env: { ...env, ...vars } })
  children.add(child)
  child.output = ''
  const record = data => { child.output = (child.output + data).slice(-65536) }
  child.stdout.on('data', record)
  child.stderr.on('data', record)
  child.done = new Promise(resolve => {
    child.on('error', err => record(err.message))
    child.on('close', code => {
      children.delete(child)
      resolve(code)
    })
  })
  return child
}
const waitReady = async (child, pattern, name) => {
  for (let i = 0; i < 300 && children.has(child); i++) {
    if (pattern.test(child.output)) return
    await delay(100)
  }
  throw new Error(name + ' did not start. Check dependencies and available ports.')
}
const stop = async (child, signal = 'SIGTERM') => {
  if (children.has(child)) child.kill(signal)
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000)
  try {
    return await child.done
  } finally {
    clearTimeout(timer)
  }
}
const freePort = async () => {
  const server = createServer().listen(0, host)
  await once(server, 'listening')
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))
  return port
}

const request = async (server, path, expected, method = 'GET', headers = {}, body) => {
  const client = server.ca ? https : http
  const req = client.request({ ...server, host, path: '/cruise' + path, method, headers,
    agent: false, signal: AbortSignal.timeout(10000) })
  const response = once(req, 'response')
  req.end(body)
  const [res] = await response
  let text = ''
  res.setEncoding('utf8')
  for await (const chunk of res) text += chunk
  assert.equal(res.statusCode, expected, method + ' ' + path + ' returned ' + res.statusCode)
  assert.equal(res.httpVersion, '1.1')
  return text
}

const verify = async (dir, dbPort, sqlPort, backend, proxy) => {
  const api = start(process.execPath, [dir + '/index.mjs'], {
    PORT: String(backend.port), BASE_URL: '/cruise', COOKIE_SECRET: 'test-only',
    MONGO_CONNECT: 'mongodb://' + host + ':' + dbPort + '/test_' + dir,
    SQLSERVER: host, SQLPORT: String(sqlPort), SHIPDB: 'test', SHIPUSER: 'test', SHIPPASS: 'test',
    TABLE_NOR1: 'test', TABLE_NOR2: 'test', TABLE_NOR3: 'test', TABLE_LGD: 'test'
  })
  await waitReady(api, new RegExp('server listening on http://127[.]0[.]0[.]1:' + backend.port + '"'), dir)
  assert.match(api.output, /SHIP MSSQL connection test failed/)
  for (const server of [backend, proxy]) {
    assert.match(await request(server, '/', 200), /swagger-initializer\.js/)
    assert.match(await request(server, '/static/swagger-initializer.js', 200), /requestInterceptor/)
    const spec = JSON.parse(await request(server, '/json', 200))
    assert.equal(spec.host, undefined)
    assert.equal(spec.schemes, undefined)
    assert.equal(spec.securityDefinitions.Bearer.name, 'Authorization')
    await request(server, '/csrqry?ship=', 400)
  }

  const path = '/csrqry/TESTSHIP/TEST001'
  const forwarded = { 'x-forwarded-for': '192.0.2.1', 'x-real-ip': '192.0.2.2' }
  await request(proxy, '/data/upload', 401, 'POST', forwarded)
  await request(proxy, path, 401, 'PATCH', forwarded)
  await request(proxy, path, 401, 'DELETE', forwarded)
  const { token, record } = issue('proxy-test', ['upload', 'patch', 'delete'], '1h')
  await updateTokens(join(tmp, 'config/access-tokens.json'), rows => rows.push(record))
  const auth = { authorization: 'Bearer ' + token }
  const oversized = await request(proxy, '/data/upload', 413, 'POST', {
    ...auth, 'content-length': String(21 * 1024 * 1024), expect: '100-continue'
  })
  assert.match(oversized, /413/)
  const report = '<CruiseReport><CruiseBasicData><ShipName>TESTSHIP</ShipName><CruiseID>TEST001</CruiseID>' +
    '<LeaderName>Test</LeaderName><StartDate>2026-01-01 10</StartDate><EndDate>2026-01-02 10</EndDate>' +
    '</CruiseBasicData></CruiseReport>'
  // Exercise nginx request buffering beyond its default 1 MiB limit.
  const xml = report.padEnd(1100000, ' ')
  const form = '--csr\r\nContent-Disposition: form-data; name="data"; filename="test.xml"\r\n' +
    'Content-Type: application/xml\r\n\r\n' + xml + '\r\n--csr--\r\n'
  await request(proxy, '/data/upload', 201, 'POST',
    { ...auth, 'content-type': 'multipart/form-data; boundary=csr' }, form)
  const rows = JSON.parse(await request(proxy, '/csrqry?ship=&crid=TEST001&append=', 200))
  assert.equal(rows.length, 1)
  assert.equal(rows[0].CruiseBasicData.ShipName, 'TESTSHIP')
  const csv = await request(proxy, path + '?format=csv&tz=8', 200)
  assert.match(csv, /TEST001/)
  assert.match(csv, /\+08:00/)
  await request(proxy, path, 200, 'PATCH', { ...auth, 'content-type': 'application/json' },
    JSON.stringify({ field: 'CruiseBasicData.CruiseID', value: 'TEST002' }))
  await request(proxy, '/csrqry/TESTSHIP/TEST002', 204, 'DELETE', auth)
  assert.deepEqual(JSON.parse(await request(backend, '/csrqry?ship=TESTSHIP', 200)), [])
  assert.equal(await stop(api, dir === 'src' ? 'SIGTERM' : 'SIGINT'), 0)
  assert.match(api.output, /Server shutdown completed/)
  assert.match(api.output, /Connection pool closed/)
  assert.match(api.output, /Connection closed/)
  assert.ok(!api.output.includes(token))
  const audit = join(tmp, 'logs/audit')
  const data = (await Promise.all((await readdir(audit)).map(name => readFile(join(audit, name), 'utf8')))).join('')
  assert.ok(!data.includes(token))
  const events = data.trim().split('\n').map(line => JSON.parse(line))
  assert.ok(events.some(e => e.status === 401 && e.xRealIp === host &&
    e.xForwardedForUntrusted === '192.0.2.1, ' + host))
  assert.ok(events.some(e => e.event === 'result' && e.status === 204 && e.peer === host))
  await rm(audit, { recursive: true })
  console.log(dir + ' passed local HTTP, nginx TLS, Swagger, Bearer, buffered XML, 413, CSV, PATCH, DELETE, audit and shutdown')
}

try {
  for (const dir of ['src', 'build', 'public']) await cp(join(root, dir), join(tmp, dir), { recursive: true })
  await symlink(join(root, 'node_modules'), join(tmp, 'node_modules'), 'dir')
  await mkdir(join(tmp, 'config'))
  await mkdir(join(tmp, 'db'))
  const dbPort = await freePort()
  const mongo = start('mongod', ['--bind_ip', host, '--port', String(dbPort), '--dbpath', join(tmp, 'db'),
    '--nounixsocket', '--wiredTigerCacheSizeGB', '0.25'])
  await waitReady(mongo, /Waiting for connections/i, 'test mongod')

  const backend = { port: await freePort() }
  const proxy = { port: await freePort() }
  const sqlPort = await freePort()
  assert.equal(new Set([backend.port, proxy.port, sqlPort]).size, 3)
  run('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', 'test.key', '-out', 'test.crt'])
  proxy.ca = await readFile(join(tmp, 'test.crt'))
  await writeFile(join(tmp, 'routes.conf'), [
    'location /cruise {', '  client_max_body_size 20M;', '  proxy_http_version 1.1;', '  proxy_set_header X-Real-IP $remote_addr;',
    '  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;',
    '  proxy_set_header X-Forwarded-Proto $scheme;', '  proxy_pass https://cruise;', '}', ''
  ].join('\n'))
  run('patch', ['--batch', '--forward', '--fuzz=0', 'routes.conf', join(root, 'deploy/cruise-http.patch')])
  await writeFile(join(tmp, 'nginx.conf'), [
    'daemon off;', 'master_process off;', 'pid nginx.pid;', 'error_log stderr notice;', 'events {}',
    'http {', '  access_log off;', '  client_body_temp_path body;', '  proxy_temp_path proxy;',
    '  fastcgi_temp_path fastcgi;', '  uwsgi_temp_path uwsgi;', '  scgi_temp_path scgi;',
    '  upstream cruise { server 127.0.0.1:' + backend.port + '; }',
    '  server { listen 127.0.0.1:' + proxy.port + ' ssl;',
    '    ssl_certificate test.crt;', '    ssl_certificate_key test.key;', '    include routes.conf;', '  }', '}'
  ].join('\n'))
  const args = ['-p', tmp, '-c', 'nginx.conf', '-e', 'stderr']
  run('nginx', [...args, '-t'])
  const nginx = start('nginx', args)
  await waitReady(nginx, /start worker processes|using the .* event method/, 'test nginx')
  for (const dir of ['src', 'build']) await verify(dir, dbPort, sqlPort, backend, proxy)
} finally {
  await Promise.all([...children].map(child => stop(child)))
  await rm(tmp, { recursive: true, force: true })
}
