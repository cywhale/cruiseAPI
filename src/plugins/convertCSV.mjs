import { AsyncParser } from '@json2csv/node' //https://github.com/juanjoDiaz/json2csv
import fs from 'fs'
import { pipeline } from 'node:stream/promises'
import fp from 'fastify-plugin'

async function convertCSV (fastify, opts) {
  fastify.decorate('json2CSV', json2CSV)

  async function json2CSV (data, file, reply, userFileName, toCsvOpts={}) {
    const asyncOpts = {}                       // Async buffer options
    const transformOpts = { objectMode: true } // stream Transform options
    const parser = new AsyncParser(toCsvOpts, asyncOpts, transformOpts)

    await pipeline(
      parser.parse(data),
      fs.createWriteStream(file, { encoding: 'utf8' })
    )

    fastify.log.info(`CSV file has been written to ${file}`)
    return reply
      .header('Content-Type', 'application/octet-stream')
      .header('Content-Disposition', 'attachment; filename=' + userFileName)
      .send(fs.createReadStream(file, { encoding: 'utf8' }))
  }
}

export default fp(convertCSV, {
  name: 'convertCSV'
})

