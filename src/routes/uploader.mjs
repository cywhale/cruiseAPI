import MultiPart from '@fastify/multipart'
import { writeCSRRecords } from '../module/csrUploadWriter.mjs'
import { protectedWrite } from '../module/writeAccess.mjs'
import { badRequest, identifier } from '../module/csrQuery.mjs'

export const autoPrefix = '/data'

export default async function uploader (fastify) {
  const { CSR, onFile } = fastify
  fastify.register(MultiPart, {
    limits: { files: 1, fields: 1, parts: 3, fileSize: 20000000, fieldSize: 32, fieldNameSize: 32 }
  })

  const prepare = async (req, reply) => {
    if (!req.isMultipart()) badRequest()
    let data, mode
    try {
      for await (const part of req.parts()) {
        if (part.file && part.fieldname === 'data' && part.filename && !data) {
          await onFile(part)
          if (part.file.truncated) badRequest()
          data = part.value
        } else if (!part.file && part.fieldname === 'mode' && mode === undefined &&
            !part.valueTruncated && typeof part.value === 'string') {
          mode = part.value.toLowerCase()
        } else badRequest()
      }
    } catch (err) {
      if (err.statusCode === 413) throw err
      badRequest()
    }
    mode ??= 'stop'
    if (!data || !['stop', 'append', 'overwrite'].includes(mode)) badRequest()
    if (mode !== 'stop' && !req.actor.scopes.includes(mode)) {
      return reply.code(403).send({ Error: 'Forbidden' })
    }
    const reports = Array.isArray(data) ? data : [data]
    const targets = []
    const records = []
    for (const report of reports) {
      const basic = report?.CruiseBasicData
      if (!basic || Object.keys(report).some(key => ['_id', '__v', 'createdAt', 'updatedAt'].includes(key))) badRequest()
      const ship = identifier(basic.ShipName)
      const id = identifier(basic.CruiseID)
      const document = new CSR(report)
      await document.validate()
      const normalized = document.toObject({ versionKey: false, depopulate: true })
      delete normalized._id
      if (ship !== normalized.CruiseBasicData?.ShipName || id !== normalized.CruiseBasicData?.CruiseID) badRequest()
      targets.push({ ship, id })
      records.push(normalized)
    }
    req.csrUpload = { mode, targets, records }
  }

  fastify.post('/upload', protectedWrite(fastify, 'upload', {
    description: 'Upload a CSR XML or JSON file in data. Optional mode is stop, append or overwrite.',
    tags: ['UPLOAD'],
    consumes: ['multipart/form-data']
  }, async (req, reply, audit) => {
    const { mode, targets, records } = req.csrUpload
    await audit({ mode, targets })
    const result = await writeCSRRecords(CSR, records, mode)
    reply.code(result.code).send(result.payload)
  }, prepare))
}
