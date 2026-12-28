import { parseArgs } from 'node:util'
import { defaultFile, issue, readTokens, updateTokens } from '../src/module/tokens.mjs'

const show = ({ id, user, scopes, expiresAt, revoked }) => {
  const status = revoked ? 'revoked' : expiresAt <= Date.now() ? 'expired' : 'active'
  const time = new Date(expiresAt + 8 * 3600000).toISOString().slice(0, 19)
  console.log(id, user, scopes.join(','), time + '+08:00', status)
}

try {
  const [command, ...args] = process.argv.slice(2)
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: { user: { type: 'string' }, scope: { type: 'string' }, ttl: { type: 'string' } }
  })
  const { user, scope, ttl } = values
  if (command === 'issue' && !positionals.length && scope) {
    const { token, record } = issue(user, scope.split(','), ttl)
    await updateTokens(defaultFile, records => records.push(record))
    show(record)
    console.log('Bearer ' + token)
  } else if (command === 'list' && !args.length) {
    for (const record of await readTokens(defaultFile)) show(record)
  } else if (command === 'revoke' && scope === undefined && ttl === undefined &&
    (user ? !positionals.length : positionals.length === 1)) {
    let count = 0
    await updateTokens(defaultFile, records => {
      for (const record of records) {
        if (user ? record.user === user : record.id === positionals[0]) {
          record.revoked = true
          count++
        }
      }
      if (!count) throw new Error('No match')
    })
    console.log('Revoked', count)
  } else throw new Error('Invalid arguments')
} catch (error) {
  console.error('Token operation failed. Check parameters, token ID, store ownership, mode and lock.', error.code ?? '')
  console.error('Usage: pnpm run csr-token issue --user NAME --scope patch,delete [--ttl 2h] | list | revoke ID | revoke --user NAME')
  process.exitCode = 1
}
