// A missing score is distinct from an assessed zero. A trend without history
// spans the possible interval for that category, including mandatory gates.
const sum = values => values.reduce((total, value) => total + value, 0)
// Ignore only the rounding noise introduced by summing or rescaling points.
function comparePoints(actual, threshold) {
  const difference = actual - threshold
  const tolerance = 8 * Number.EPSILON * Math.max(1, Math.abs(actual), Math.abs(threshold))
  return Math.abs(difference) <= tolerance ? 0 : Math.sign(difference)
}
const known = value => typeof value === 'number' && Number.isFinite(value)
export const factorKey = (id, index) => id + '.f' + index
const maximumKey = id => 'max:' + id
function inputMaximum(item, scores) {
  return scores[maximumKey(item.id)] ?? item.max
}
function coursePoints(item, scores) {
  const raw = scores[item.id]
  if (!known(raw)) return undefined
  const maximum = inputMaximum(item, scores)
  return item.max && maximum !== item.max ? (raw / maximum) * item.max : raw
}
export const counterKey = id => 'counter.' + id

function factorPoints(item, index, scores) {
  return coursePoints({id: factorKey(item.id, index), max: 1}, scores)
}

function forecastItem(actual, max, rate, scenario, upper) {
  if (known(actual)) return actual
  if (scenario === 'earned' || max == null) return 0
  if (scenario === 'perfect') return max
  return max * (rate ?? Number(upper))
}

function tally(group, scores, scenario, upper, fallbackRate) {
  const values = {}
  let total = 0
  let limit = group.cap ?? null
  let count = 0
  if (group.pool) {
    limit = group.pool
    const earned = scores[group.id + '.points']
    const played = scores[group.id + '.played']
    count = known(earned) ? 1 : 0
    if (known(earned) && known(played)) {
      const rate = played > 0 ? earned / played : null
      total = earned + forecastItem(null, limit - played, rate ?? fallbackRate, scenario, upper)
    } else {
      // An earned total on its own does not tell us how many points were on offer.
      const ceiling = scenario === 'perfect' || (scenario === 'trend' && upper)
      total = ceiling ? limit : Math.max(earned ?? 0, (fallbackRate ?? 0) * limit)
    }
  } else {
    // An override changes the input scale. Known syllabus weights stay fixed.
    const points = Object.fromEntries(group.items.map(item => [item.id, coursePoints(item, scores)]))
    const items = group.items.map(item => ({...item, max: item.max ?? inputMaximum(item, scores)}))
    const maximaKnown = items.every(item => known(item.max))
    if (limit == null && maximaKnown) limit = sum(items.map(i => i.max))
    const withHistory = items.filter(i => !i.factors && known(i.max) && known(points[i.id]))
    const played = sum(withHistory.map(i => i.max))
    const rate = played ? sum(withHistory.map(i => points[i.id])) / played : fallbackRate
    // Each factor is forecast separately when only one half of a lab is posted.
    const factorRates = new Map()
    for (const item of items) {
      item.factors?.forEach((label, index) => {
        const value = factorPoints(item, index, scores)
        if (!known(value)) return
        const samples = factorRates.get(label) ?? []
        samples.push(value)
        factorRates.set(label, samples)
      })
    }
    for (const item of items) {
      if (item.factors) {
        const factors = item.factors.map((label, index) => {
          const samples = factorRates.get(label) ?? []
          return forecastItem(factorPoints(item, index, scores), 1,
            samples.length ? sum(samples) / samples.length : fallbackRate == null ? null : fallbackRate ** (1 / item.factors.length), scenario, upper)
        })
        values[item.id] = item.max * factors.reduce((a, b) => a * b, 1)
        if (item.factors.every((_, i) => known(scores[factorKey(item.id, i)]))) count++
      } else {
        const value = points[item.id]
        if (known(value)) count++
        // Optional bonuses have no assumed future awards at the current pace.
        const effectiveScenario = group.bonus && scenario === 'trend' ? 'earned' : scenario
        values[item.id] = forecastItem(value, item.max, rate, effectiveScenario, upper)
      }
    }
    total = sum(Object.values(values))
    if (limit != null) {
      const pendingUnknown = items.some(i => i.max == null && !known(scores[i.id]))
      if (pendingUnknown && (scenario === 'perfect' || (scenario === 'trend' && upper) || (scenario === 'pace' && !group.bonus))) {
        // Only assign the unallocated pool. Known losses on graded items stay lost.
        const unallocated = Math.max(0, limit - sum(items.map(i => i.max ?? points[i.id] ?? 0)))
        total += unallocated * (scenario === 'pace' ? rate : 1)
      }
      total = Math.min(total, limit)
    }
  }
  if (group.zeroWhen && (scores[counterKey(group.zeroWhen.counter)] ?? 0) > group.zeroWhen.above) total = 0
  if (group.bands) {
    total = (group.bands.filter(([min]) => total >= min).at(-1) ?? [0, 0])[1]
    limit = group.bands.at(-1)[1]
  }
  return {total, limit, values, count}
}

export function evaluate(course, route, scores = {}, scenario = 'earned', upper = false, fallbackRate) {
  const parts = {}
  for (const id of route.groups) {
    const group = course.groups.find(g => g.id === id)
    const keepBonus = group.bonus && scenario === 'pace'
    const result = keepBonus ? tally(group, scores, 'earned', false) : tally(group, scores, scenario, upper, fallbackRate)
    const target = route.weights?.[id]
    if (target != null) {
      result.total = result.total / result.limit * target
      result.limit = target
    }
    parts[id] = result
  }
  const maximum = course.maximum ?? 100
  const rawTotal = sum(Object.values(parts).map(p => p.total))
  const required = course.groups.filter(g => route.groups.includes(g.id) && !g.bonus)
  const knownCapacity = required.length && required.every(g => parts[g.id].limit != null)
  const capacity = route.pointsMax ?? (knownCapacity ? sum(required.map(g => parts[g.id].limit)) : maximum)
  let total = Math.min(maximum, rawTotal * maximum / (capacity || maximum))
  if (course.estimateRemainder && (scenario === 'perfect' || (scenario === 'trend' && upper))) {
    const items = required.flatMap(group => group.items)
    const pending = items.some(item => inputMaximum(item, scores) == null && !known(scores[item.id]))
    if (pending) {
      const lost = sum(items.filter(item => known(scores[item.id])).map(item =>
        Math.max(0, (item.max ?? inputMaximum(item, scores) ?? 0) - coursePoints(item, scores))))
      total = Math.max(total, maximum - lost)
    }
  }
  if (course.estimateRemainder && scenario === 'pace') {
    const items = required.flatMap(group => group.items)
    if (items.some(item => inputMaximum(item, scores) == null && !known(scores[item.id]))) {
      const allocated = sum(items.map(item => item.max ?? inputMaximum(item, scores) ?? scores[item.id] ?? 0))
      total = Math.min(maximum, total + Math.max(0, capacity - allocated) * fallbackRate * maximum / capacity)
    }
  }
  const blocked = []
  if (route.unavailableAfter && known(scores[route.unavailableAfter])) {
    return {parts, total, grade: null, blocked: ['Przystąpiono do egzaminu'], unavailable: true}
  }
  for (const [id, label, max] of course.counters ?? []) {
    if (max != null && (scores[counterKey(id)] ?? 0) > max) blocked.push(label)
  }
  for (const gate of route.gates ?? []) {
    const ids = gate.groups ?? (gate.group ? [gate.group] : route.groups)
    const amount = sum(ids.map(id => parts[id].total))
    if (gate.each) {
      const group = course.groups.find(g => g.id === gate.each)
      if (group.items.some(i => comparePoints(parts[group.id].values[i.id], i.max * gate.fraction) < 0)) blocked.push(group.name)
    } else if (gate.min != null ? comparePoints(amount, gate.min) < 0 : comparePoints(amount, gate.above) <= 0) {
      blocked.push(ids.map(id => course.groups.find(g => g.id === id).name).join(' + '))
    }
  }
  let grade = null
  if (course.scale || route.fixedGrade) {
    grade = 2
    if (!blocked.length) {
      grade = route.fixedGrade ?? 2
      if (!route.fixedGrade) {
        for (const [min, value, mode] of course.scale) {
          const comparison = comparePoints(total, min)
          if ((course.strictScale || mode === 'strict') ? comparison > 0 : comparison >= 0) grade = value
        }
        if (course.uncertain?.some(([lo, hi]) => total > lo && total <= hi)) grade = null
      }
    }
  }
  return {parts, total, grade, blocked}
}

// Use only assessed work with a denominator. Convert to syllabus points before
// pooling, so a teacher's change of input scale cannot change its influence.
function observedPace(course, route, scores) {
  let earned = 0, assessed = 0, count = 0
  for (const group of course.groups) {
    if (!route.groups.includes(group.id) || group.bonus) continue
    const capacity = group.pool ?? group.cap ?? sum(group.items.map(i => i.max ?? inputMaximum(i, scores) ?? 0))
    const weight = route.weights?.[group.id] ?? group.bands?.at(-1)[1] ?? capacity
    const factor = capacity ? weight / capacity : 1
    function add(value, max) {
      if (!known(value) || !max || !factor) return
      earned += value * factor
      assessed += max * factor
      count++
    }
    if (group.pool) {
      add(scores[group.id + '.points'], scores[group.id + '.played'])
      continue
    }
    for (const item of group.items) {
      if (item.factors) {
        const values = item.factors.map((_, i) => factorPoints(item, i, scores))
        if (values.every(known)) add(item.max * values.reduce((a,b) => a*b, 1), item.max)
      } else {
        add(coursePoints(item, scores), item.max ?? inputMaximum(item, scores))
      }
    }
  }
  return {rate: assessed ? Math.min(1, earned / assessed) : null, count}
}

export function projection(course, route, scores = {}) {
  const {rate, count} = observedPace(course, route, scores)
  return {
    pace: rate == null ? null : {...evaluate(course, route, scores, 'pace', false, rate), samples: count},
    earned: evaluate(course, route, scores),
    low: evaluate(course, route, scores, 'trend'),
    high: evaluate(course, route, scores, 'trend', true),
    perfect: evaluate(course, route, scores, 'perfect', true)
  }
}

// Board rows use the original grading-system units whenever they form a single scale.
export function reportedGroup(group, scores, earned) {
  if (group.pool || group.bands || group.zeroWhen || group.items.some(item => item.factors)) return earned
  const items = group.items
  const hasOverride = items.some(item => scores[maximumKey(item.id)] != null)
  const maxima = items.map(item => inputMaximum(item, scores))
  const allKnown = maxima.every(known)
  const changedScale = items.some(item => item.max != null && inputMaximum(item, scores) !== item.max)
  const limit = allKnown && (hasOverride || !group.cap) ? sum(maxima) : changedScale ? null : group.cap
  return {count: earned.count, total: sum(items.map(item => scores[item.id] ?? 0)), limit}
}

export function fieldsFor(group, scores = {}) {
  if (group.pool) return [
    {key: group.id + '.points', label: 'Zdobyte punkty', max: group.pool},
    {key: group.id + '.played', label: 'Pula ocenionych aktywności', max: group.pool}
  ]
  function pointField(key, label, defaultMaximum, unit) {
    const maximumLimit = defaultMaximum == null ? group.cap : undefined
    const base = scores[maximumKey(key)] ?? defaultMaximum
    const field = {key, label, max: base ?? maximumLimit, percentBase: base, unit}
    if (unit !== 'percent') Object.assign(field, {maximumKey: maximumKey(key), defaultMaximum, maximumLimit})
    return field
  }
  return group.items.flatMap(item => item.factors
    ? item.factors.map((label, index) => pointField(factorKey(item.id, index), item.label + ' · ' + label, 1))
    : pointField(item.id, item.label, item.max, group.unit))
}

export function validateScores(course, scores) {
  if (!scores || typeof scores !== 'object' || Array.isArray(scores)) throw Error('Niepoprawna lista wyników.')
  const fields = course.groups.flatMap(group => fieldsFor(group, scores))
  for (const field of [...fields]) {
    if (field.maximumKey) fields.push({key: field.maximumKey, label: 'Maksimum · ' + field.label,
      positive: true, max: field.maximumLimit})
  }
  for (const [id, label] of course.counters ?? []) fields.push({key: counterKey(id), label, integer: true})
  for (const [key, value] of Object.entries(scores)) {
    const field = fields.find(f => f.key === key)
    if (!field || !known(value) || value < 0 || (field.positive && value === 0) || (field.max != null && value > field.max) || (field.integer && !Number.isInteger(value))) {
      throw Error('Niepoprawny wynik: ' + (field?.label ?? key))
    }
  }
  for (const g of course.groups) {
    if (g.pool && scores[g.id + '.points'] > scores[g.id + '.played']) throw Error('Zdobyte punkty przekraczają ocenioną pulę.')
    if (g.cap && !g.pool) {
      const {values} = tally(g, scores, 'earned', false)
      if (comparePoints(sum(Object.values(values)), g.cap) > 0) throw Error('Przekroczono limit grupy: ' + g.name)
    }
  }
}
