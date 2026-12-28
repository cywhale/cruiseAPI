import { parseTimezoneOffset } from './timezoneFormatter.mjs'

export const badRequest = () => {
  throw Object.assign(new Error('Invalid CSR request'), { statusCode: 400 })
}

const sections = ['CruiseData', 'Physical', 'Biogeochemical', 'Biology', 'Geology', 'Geophysics', 'Atmosphere', 'Other']
const fields = {
  ship: ['CruiseBasicData.ShipName'],
  crid: ['CruiseBasicData.CruiseID'],
  leader: ['CruiseBasicData.LeaderName'],
  plan: ['CruiseBasicData.PlanName'],
  user: ['CruiseBasicData.LeaderName', 'CruiseBasicData.Technician', 'Participants.Name'],
  item: ['CruiseData.Item', ...sections.slice(1).map(key => key + '.Equipment')]
}
const optionalFilters = ['ship', 'crid', 'leader', 'user', 'plan']
const options = ['format', 'tz', 'append']
const filters = [...Object.keys(fields), 'start', 'end']

export const checkQuery = (req, keys, allowEmpty = []) => {
  // Run before AJV can remove extra fields or coerce arrays.
  const raw = req.raw.url.split('?').slice(1).join('?')
  // Validate the wire representation only. Never decode parsed values again.
  try {
    decodeURI(raw)
  } catch {
    badRequest()
  }
  for (const [key, value] of Object.entries(req.query)) {
    if (!keys.includes(key) || typeof value !== 'string' || value.length > 512 ||
        /[\x00-\x1f\x7f\ufffd]/.test(value)) badRequest()
    if (value === '' && allowEmpty.includes(key)) continue
    if (!value.trim() && key !== 'append') badRequest()
  }
}

export const identifier = value => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value)) badRequest()
  return value
}

export const parseDate = value => {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?)?$/.test(value)) badRequest()
  const date = new Date(value)
  const day = value.slice(0, 10)
  if (!Number.isFinite(+date) || new Date(day).toISOString().slice(0, 10) !== day) badRequest()
  return date
}

const list = value => {
  const parts = value.split(',').map(part => part.trim())
  if (parts.length > 32 || parts.some(part => !part)) badRequest()
  return parts
}

const literal = value => value.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&')

const pattern = (value, key) => {
  const id = key === 'ship' || key === 'crid'
  if (id && !/^[a-z0-9_.*-]{1,64}$/i.test(value)) badRequest()
  if (!/[\p{L}\p{N}]/u.test(value) || (value.match(/\*/g) ?? []).length > 3) badRequest()
  // Only generate bounded optional separators. Never use Mongo extended mode
  // (where literal spaces and '#' would be interpreted as syntax).
  const fuzzy = key === 'user' || key === 'item'
  const parts = value.split('*').map(part => {
    if (key === 'item' && (part.match(/-/g) ?? []).length <= 3) {
      return part.split(/\s*-\s*/).map(literal).join('-?\\s{0,3}')
    }
    if (['leader', 'user', 'plan'].includes(key) && (part.match(/\./g) ?? []).length <= 3) {
      return part.split(/\.\s*/).map(literal).join('\\.?\\s{0,3}')
    }
    return literal(part)
  })
  const source = parts.join('.*')
  return new RegExp(fuzzy ? source.replace(/^(?:\.\*)+|(?:\.\*)+$/g, '') : '^' + source + '$', 'i')
}

export const buildQuery = (req, detail) => {
  checkQuery(req, detail ? options : [...filters, ...options], detail ? [] : optionalFilters)
  const q = detail ? { ...req.query, ship: req.params.ship, crid: req.params.id } : req.query
  if (q.format && !/^(csv|json)$/i.test(q.format)) badRequest()
  const offset = parseTimezoneOffset(q.tz)
  if (offset === undefined) badRequest()
  const query = {}
  const and = []
  for (const [key, paths] of Object.entries(fields)) {
    if (q[key] === undefined || (!detail && q[key] === '') || q[key].trim() === '*') continue
    const expressions = list(q[key]).map(value => pattern(value, key))
    const condition = { $in: expressions }
    if (paths.length === 1) query[paths[0]] = condition
    else and.push({ $or: paths.map(path => ({ [path]: condition })) })
  }
  const start = q.start && parseDate(q.start)
  const end = q.end && parseDate(q.end)
  if (start && end && start > end) badRequest()
  if (start) and.push({ 'CruiseBasicData.StartDate': { $gte: start } })
  if (end) and.push({ 'CruiseBasicData.StartDate': { $lte: end } })
  if (!Object.keys(query).length && !and.length) badRequest()
  const append = !q.append?.trim() || q.append.trim() === '*' ? [] : list(q.append).map(name => {
    const section = sections.find(s => s.toLowerCase() === name.toLowerCase())
    if (!section) badRequest()
    return section
  })
  if (new Set(append).size !== append.length) badRequest()
  for (const name of append) and.push({ [name]: { $exists: true } })
  if (and.length) query.$and = and
  return { query, offset, append }
}

export const querySchema = detail => ({
  type: 'object',
  additionalProperties: false,
  properties: Object.fromEntries((detail ? options : [...filters, ...options]).map(name => [
    name, {
      type: 'string',
      maxLength: 512,
      ...(optionalFilters.includes(name) && { description: 'Empty string is ignored. At least one effective filter is required.' }),
      ...(name === 'tz' && { description: 'UTC offset, e.g. 8 or -05:30' })
    }
  ]))
})
