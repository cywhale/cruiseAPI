export const normalizeUploadMode = (mode) => {
  if (typeof mode === 'undefined') return 'stop'

  const normalized = mode.toLowerCase()
  return ['append', 'stop', 'overwrite'].includes(normalized)
    ? normalized
    : 'stop'
}

export const getCSRIdentityQuery = (record) => {
  const ship = record.CruiseBasicData.ShipName
  const cruiseId = record.CruiseBasicData.CruiseID

  return {
    $and: [
      { 'CruiseBasicData.ShipName': { $eq: ship } },
      { 'CruiseBasicData.CruiseID': { $eq: cruiseId } }
    ]
  }
}

export const writeCSRRecords = async (CSR, records, modeInput) => {
  const data = Array.isArray(records) ? records : [records]
  const mode = normalizeUploadMode(modeInput)
  const dup = []
  let payload = 'Data'
  let code = 201
  let i = 0

  for (const record of data) {
    const ship = record.CruiseBasicData.ShipName
    const cruiseId = record.CruiseBasicData.CruiseID
    const query = getCSRIdentityQuery(record)
    const existingData = await CSR.findOne(query)

    if (existingData) {
      dup.push(`${ship}-${cruiseId}-${i}`)
      if (mode === 'overwrite') {
        await CSR.replaceOne(query, record, { upsert: true })
      } else if (mode === 'append') {
        await CSR.create(record)
      }
    } else {
      await CSR.create(record)
      payload = payload + ` ${ship}-${cruiseId}-${i},`
    }

    i = i + 1
  }

  if (dup.length === i && mode === 'stop') {
    code = 200
  }

  const dupPayload = dup.length > 0
    ? ` but ${dup.join(',')} are duplicated with write-in-mode is '${mode}'.\n`
    : '.\n'

  payload = payload.replace(/,$/, '') + ' were successfully uploaded' + dupPayload

  return { code, payload, dup, mode }
}
