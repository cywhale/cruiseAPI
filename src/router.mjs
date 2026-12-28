import AutoLoad from '@fastify/autoload'
import { join } from 'desm'
import { handleError } from './module/writeAccess.mjs'

export default async function router (fastify, opts) {
  // One shared queue even when esbuild bundles each route separately.
  let pending = Promise.resolve()
  fastify.decorate('serializeCSRWrite', run => {
    const task = pending.then(run)
    pending = task.catch(() => {})
    return task
  })
  fastify.setErrorHandler(handleError)
  fastify.register(AutoLoad, {
    dir: join(import.meta.url, 'routes'),
    dirNameRoutePrefix: false,
    options: { ...opts, prefix: fastify.config.BASE_URL + '/' }
  })
}
