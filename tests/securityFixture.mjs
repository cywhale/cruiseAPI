import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { issue, updateTokens } from '../src/module/tokens.mjs'

export const securityFixture = async app => {
  const dir = await mkdtemp(join(tmpdir(), 'csr-security-'))
  const file = join(dir, 'tokens.json')
  const logs = join(dir, 'audit')
  app.decorate('csrTokenFile', file)
  app.decorate('csrAuditPath', logs)
  const create = async (...scopes) => {
    const { token, record } = issue('test-user', scopes)
    await updateTokens(file, rows => rows.push(record))
    return { authorization: 'Bearer ' + token }
  }
  return { create, file, logs, cleanup: () => rm(dir, { recursive: true, force: true }) }
}
