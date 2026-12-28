const asArray = (value) => {
  if (value === undefined || value === null) return []
  return Array.isArray(value) ? value : [value]
}

const cleanText = (value) => {
  if (value === undefined || value === null) return undefined
  return value.toString().trim()
}

const normalizeInstrumentItem = (item) => {
  if (!item || typeof item !== 'object') return null

  const key = cleanText(item.key ?? item.Key)
  const value = cleanText(item.value ?? item.Value)
  const checkValue = cleanText(item.checkValue ?? item.CheckValue)
  const malfunctionDescription = cleanText(item.malfunctionDescription ?? item.MalfunctionDescription)
  const processingDescription = cleanText(item.processingDescription ?? item.ProcessingDescription)

  if (!key && !value && !checkValue && !malfunctionDescription && !processingDescription) return null

  const normalized = {}
  if (key) normalized.key = key
  if (value) normalized.value = value
  if (checkValue) normalized.checkValue = checkValue
  if (malfunctionDescription) normalized.malfunctionDescription = malfunctionDescription
  if (processingDescription) normalized.processingDescription = processingDescription
  return normalized
}

const normalizeInstrumentItems = (block) => {
  if (!block || typeof block !== 'object') return []

  if (Array.isArray(block.items)) {
    return block.items
      .map(normalizeInstrumentItem)
      .filter(Boolean)
  }

  const keys = asArray(block.Key)
  const values = asArray(block.Value)
  const checkValues = asArray(block.CheckValue)
  const malfunctionDescriptions = asArray(block.MalfunctionDescription)
  const processingDescriptions = asArray(block.ProcessingDescription)
  const length = Math.max(keys.length, values.length, checkValues.length)
  const hasItemDescriptions =
    malfunctionDescriptions.length === length ||
    processingDescriptions.length === length
  const items = []

  for (let index = 0; index < length; index += 1) {
    const item = normalizeInstrumentItem({
      Key: keys[index],
      Value: values[index],
      CheckValue: checkValues[index],
      MalfunctionDescription: hasItemDescriptions ? malfunctionDescriptions[index] : undefined,
      ProcessingDescription: hasItemDescriptions ? processingDescriptions[index] : undefined
    })
    if (item) items.push(item)
  }

  return items
}

const normalizeInstrumentBlock = (block, withDescriptions = false) => {
  if (!block || typeof block !== 'object') return undefined

  const items = normalizeInstrumentItems(block)
  const normalized = {}
  if (items.length > 0) {
    normalized.items = items
  }

  if (withDescriptions) {
    const malfunction = Array.isArray(block.MalfunctionDescription)
      ? undefined
      : cleanText(block.MalfunctionDescription)
    const processing = Array.isArray(block.ProcessingDescription)
      ? undefined
      : cleanText(block.ProcessingDescription)
    if (malfunction) normalized.MalfunctionDescription = malfunction
    if (processing) normalized.ProcessingDescription = processing
  }

  return Object.keys(normalized).length > 0 ? normalized : undefined
}

export const normalizeCSRInstruments = (data) => {
  if (!data || typeof data !== 'object') return data

  const shipboard = normalizeInstrumentBlock(data.ShipboardInstrument, true)
  const nonshipboard = normalizeInstrumentBlock(data.NonshipboardInstrument, false)

  if (shipboard) {
    data.ShipboardInstrument = shipboard
  } else {
    delete data.ShipboardInstrument
  }

  if (nonshipboard) {
    data.NonshipboardInstrument = nonshipboard
  } else {
    delete data.NonshipboardInstrument
  }

  return data
}
