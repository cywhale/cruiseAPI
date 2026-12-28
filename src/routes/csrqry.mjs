import fs from 'node:fs'
import tmp from 'tmp'
import { csrJsonSchema } from '../models/csrSchema.mjs'
import { buildQuery, querySchema } from '../module/csrQuery.mjs'
import { registerWrites } from '../module/csrWrites.mjs'
import { formatCSRDateFieldsForOutput, formatDateWithOffset } from '../module/timezoneFormatter.mjs'

export const autoPrefix = '/csrqry'

export default async function csrqry (fastify) {
  const { CSR, json2CSV } = fastify
  const toCSVArray = (value) => {
    if (Array.isArray(value)) return value
    if (value === undefined || value === null) return []
    return [value]
  }
  const getArrStr = (arr) => toCSVArray(arr).filter(x => x.toString().trim() !== '').join(',')
  const getArrStr2= (arr) => toCSVArray(arr).filter(x => x.toString().trim() !== '').join('、')
  const getSplitNum = (x) => {
    const values = toCSVArray(x).filter(item => item.toString().trim() !== '')
    if (values.length === 0) return 0
    let str = values.join('、') //some names has ',' inside, so cannot join with comma
    let out = str.split(/、/) //split(/,|,s|、|，/)
    return out.length
  }

  const formatCsvDate = (value, offsetMinutes) => {
    if (offsetMinutes === undefined || offsetMinutes === null) return value
    return formatDateWithOffset(value, offsetMinutes)
  }

  const csrCsvFields = [
          { label: 'ShipName', value: 'CruiseBasicData.ShipName' },
          { label: 'CruiseID', value: 'CruiseBasicData.CruiseID' },
          { label: 'LeaderName', value: 'CruiseBasicData.LeaderName' },
          { label: 'ExploreOcean', value: 'CruiseBasicData.ExploreOcean' },
          { label: 'FarestDistance', value: 'CruiseBasicData.FarestDistance' },
          { label: 'TotalDistance', value: 'CruiseBasicData.TotalDistance' },
          { label: 'FuelConsumption', value: 'CruiseBasicData.FuelConsumption' },
          { label: 'StartDate', value: (row) => formatCsvDate(row.CruiseBasicData.StartDate, row.__tzOffsetMinutes) },
          { label: 'EndDate', value: (row) => formatCsvDate(row.CruiseBasicData.EndDate, row.__tzOffsetMinutes) },
          { label: 'StartPort', value: 'CruiseBasicData.StartPort' },
          { label: 'EndPort', value: 'CruiseBasicData.EndPort' },
          { label: 'DurationDays', value: 'CruiseBasicData.DurationDays' },
          { label: 'DurationHours', value: 'CruiseBasicData.DurationHours' },
          { label: 'PlanName', value: 'CruiseBasicData.PlanName' },
          { label: 'Technician', value: 'CruiseBasicData.Technician' },
          { label: 'Remark', value: 'CruiseBasicData.Remark' },
          { label: 'ProjectType', value: (row) => getArrStr(row.CruiseBasicData.ProjectType) },
          // Participants
          { label: 'Participants_Department', value: (row) => getArrStr(row.Participants?.Department) },
          { label: 'Participants_Name', value: (row) => getArrStr2(row.Participants?.Name) },
          { label: 'Participants_Num', value: (row) => getSplitNum(row.Participants?.Name) },
          // Variable fields like CruiseData, Physical, etc are added dynamically in csvHandler()
          // createdAt and updatedAt
          //{ label: 'CreatedAt', value: 'createdAt' },
          //{ label: 'UpdatedAt', value: 'updatedAt' }
        ]

  const getDateTimeFileName = (prefix='csr', ext='.csv', time_enable=true) => {
    const now = new Date()
    const year = now.getFullYear()
    const month = (now.getMonth() + 1).toString().padStart(2, '0') // Month is 0-indexed
    const day = now.getDate().toString().padStart(2, '0')
    if (!time_enable) {
      return `${prefix}_${year}-${month}-${day}${ext}`
    }

    const hours = now.getHours().toString().padStart(2, '0');
    const minutes = now.getMinutes().toString().padStart(2, '0');
    const seconds = now.getSeconds().toString().padStart(2, '0');
    return `${prefix}_${year}-${month}-${day}T${hours}${minutes}${seconds}${ext}`;
  }

  const withTimezoneContext = (data, offsetMinutes) => {
    if (offsetMinutes === null || offsetMinutes === undefined) return data
    return data.map((record) => {
      const output = typeof record.toObject === 'function'
        ? record.toObject({ depopulate: true })
        : { ...record }
      output.__tzOffsetMinutes = offsetMinutes
      return output
    })
  }

  const csvHandler = async (data, filename, reply, format, appendKey=[], offsetMinutes=null) => {
    if (typeof format !== 'undefined' && format.trim().toLowerCase() === 'csv') {
      let appendFields = [...csrCsvFields]
      const csvData = withTimezoneContext(data, offsetMinutes)
      if (appendKey.length > 0) {
        for (const xkey of appendKey) {
          if (xkey === 'CruiseData') {
            //Assuming CruiseData.Item and similar are arrays
            appendFields =
              [...appendFields,
               ...[{ label: 'Item', value: (row) => getArrStr(row.CruiseData?.Item) },
                   { label: 'CollectionNum', value: (row) => getArrStr(row.CruiseData?.CollectionNum) },
                   { label: 'CollectionOwner', value: (row) => getArrStr(row.CruiseData?.CollectionOwner) },
                   { label: 'ReasonChecked', value: (row) => getArrStr(row.CruiseData?.ReasonChecked) },
                   { label: 'Reason', value: (row) => getArrStr(row.CruiseData?.Reason) }]
              ]
          } else {
            appendFields =
              [...appendFields,
               ...[{ label: `${xkey}_Equipment`,value: (row) => getArrStr(row[xkey]?.Equipment) },
                   { label: `${xkey}_Summary1`, value: (row) => getArrStr(row[xkey]?.Summary1) },
                   { label: `${xkey}_Summary2`, value: (row) => getArrStr(row[xkey]?.Summary2) },
                   { label: `${xkey}_DataOwner`,value: (row) => getArrStr(row[xkey]?.DataOwner) }]
              ]
          }
        }
      }

      let cleanupTempFile = () => {}
      try {
        const tmpFile = tmp.fileSync({
          postfix: '.csv',
          discardDescriptor: true
        })
        let cleaned = false
        cleanupTempFile = () => {
          if (cleaned) return
          cleaned = true
          try {
            tmpFile.removeCallback()
          } catch (err) {
            fastify.log.error({ code: err.code }, 'Failed to remove CSV temporary file')
          }
        }

        reply.raw.once('finish', cleanupTempFile)
        reply.raw.once('close', cleanupTempFile)

        return await json2CSV(
          csvData,
          tmpFile.name,
          reply,
          filename,
          { fields: appendFields, withBOM: true }
        )
      } catch (err) {
        cleanupTempFile()
        fastify.log.error({ code: err.code }, 'CSV generation failed')
        return reply.code(500).send({ Error: 'CSV generation failed' })
      }
    } else {
      return reply.code(200).send(formatCSRDateFieldsForOutput(data, offsetMinutes))
    }
  }

  for (const detail of [true, false]) {
    fastify.get(detail ? '/:ship/:id' : '/', {
      schema: {
        description: 'Public CSR search. Supply at least one effective filter. Commas and * supported.',
        tags: ['CSR'],
        ...(detail && { params: {
          type: 'object', required: ['ship', 'id'],
          properties: { ship: { type: 'string' }, id: { type: 'string' } }
        } }),
        querystring: querySchema(detail),
        response: { 200: { type: 'array', items: csrJsonSchema } }
      },
      async preValidation (req) {
        req.csrSearch = buildQuery(req, detail)
      }
    }, async (req, reply) => {
      const { query, offset, append } = req.csrSearch
      const rows = await CSR.find(query, { _id: 0 }, {
        sort: { 'CruiseBasicData.ShipName': 1, 'CruiseBasicData.StartDate': -1 },
        maxTimeMS: 15000
      })
      await csvHandler(rows, getDateTimeFileName(), reply, req.query.format, append, offset)
    })
  }

  registerWrites(fastify)
}
