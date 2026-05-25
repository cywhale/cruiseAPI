import AutoLoad from '@fastify/autoload'
import MultiPart from '@fastify/multipart'
import { join } from 'desm'
import { writeCSRRecords } from './module/csrUploadWriter.mjs'

export default async function router (fastify, opts) {
  const { CSR, onFile } = fastify

  fastify.register(MultiPart, {
    limits: {
      fieldNameSize: 100, // Max field name size in bytes
      fieldSize: 2000000, // Max field value size in bytes
      fields: 100,        // Max number of non-file fields
      fileSize: 20000000, // For multipart forms, the max file size in bytes
      files: 1,           // Max number of file fields
      headerPairs: 20000  // Max number of header key=>value pairs
    },
    attachFieldsToBody: 'keyValues', //Note, only for small files: https://backend.cafe/fastify-multipart-upload
    onFile //it will register onFile for all routes.
  })
/*
  fastify.addHook('preHandler', async (req, reply) => {
    // Check if the route is '/data/upload' or if the file's mimetype is XML
    if (
      req.routerPath === '/data/upload' ||
      (req.isMultipart() && req.headers['content-type'].includes('xml'))
    ) {
      // Register the onFile plugin for XML file handling
      req.onFile(onFile)
    }
  })
*/
  fastify.addHook('onSend', async (req, reply, payload) => {
    if (req.method === 'POST' && req.url === '/cruise/data/upload') {
      //fastify.log.info("keyValues: " + JSON.stringify(req.body.data))
      //const result = req.body.data // that configured in router.mjs, and modified in onFile
      const { code, payload } = await writeCSRRecords(CSR, req.body.data, req.body.mode)
      fastify.log.info(payload)
      //old: Note at this time, uploading is done, so cannot use findOne (always has at least one)
      //if (existingData && existingData.length > 1) {
      //  payload = JSON.stringify({"Warning": `Database has duplicated ship/cruise: ${shipx}/${cridx}! Check it!!`})
      //} else {
      //  payload = JSON.stringify({"Success": `Upload at ${new Date().toISOString()}`})
      //}
      reply.code(code) //.send(payload)
      return payload
    }
  })

  fastify.register(AutoLoad, {
      dir: join(import.meta.url, 'routes'),
      dirNameRoutePrefix: false,
      options: Object.assign({prefix: `${fastify.config.BASE_URL}/`}, opts)
  })
}
