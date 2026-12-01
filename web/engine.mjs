// A missing score is distinct from an assessed zero. A trend without history
// spans the possible interval for that category, including mandatory gates.
const sum = values => values.reduce((total, value) => total + value, 0)
const known = value => typeof value === 'number' && Number.isFinite(value)
export const factorKey = (id, index) => id + '.f' + index
export const counterKey = id => 'counter.' + id

function forecastItem(actual, max, rate, scenario, upper) {
  if (known(actual)) return actual
  if (scenario === 'earned' || max == null) return 0
  if (scenario === 'perfect') return max
  return max * (rate ?? Number(upper))
}

function tally(group, scores, scenario, upper) {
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
      total = earned + forecastItem(null, limit - played, rate, scenario, upper)
    } else {
      // An earned total on its own does not tell us how many points were on offer.
      const ceiling = scenario === 'perfect' || (scenario === 'trend' && upper)
      total = ceiling ? limit : (earned ?? 0)
    }
  } else {
    const items = group.items
    const maximaKnown = items.every(item => known(item.max))
    if (limit == null && maximaKnown) limit = sum(items.map(i => i.max))
    const withHistory = items.filter(i => !i.factors && known(i.max) && known(scores[i.id]))
    const played = sum(withHistory.map(i => i.max))
    const rate = played ? sum(withHistory.map(i => scores[i.id])) / played : null
    // Each factor is forecast separately when only one half of a lab is posted.
    const factorRates = new Map()
    for (const item of items) {
      item.factors?.forEach((label, index) => {
        const value = scores[factorKey(item.id, index)]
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
          return forecastItem(scores[factorKey(item.id, index)], 1,
            samples.length ? sum(samples) / samples.length : null, scenario, upper)
        })
        values[item.id] = item.max * factors.reduce((a, b) => a * b, 1)
        if (item.factors.every((_, i) => known(scores[factorKey(item.id, i)]))) count++
      } else {
        const value = scores[item.id]
        if (known(value)) count++
        // Optional bonuses have no assumed future awards at the current pace.
        const effectiveScenario = group.bonus && scenario === 'trend' ? 'earned' : scenario
        values[item.id] = forecastItem(value, item.max, rate, effectiveScenario, upper)
      }
    }
    total = sum(Object.values(values))
    if (limit != null) {
      const pendingUnknown = items.some(i => i.max == null && !known(scores[i.id]))
      if (pendingUnknown && (scenario === 'perfect' || (scenario === 'trend' && upper))) {
        // Only assign the unallocated pool. Known losses on graded items stay lost.
        const unallocated = Math.max(0, limit - sum(items.map(i => i.max ?? scores[i.id] ?? 0)))
        total += unallocated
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

export function evaluate(course, route, scores = {}, scenario = 'earned', upper = false) {
  const parts = {}
  for (const id of route.groups) {
    const group = course.groups.find(g => g.id === id)
    const result = tally(group, scores, scenario, upper)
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
    const pending = course.groups.some(g => route.groups.includes(g.id) &&
      g.items.some(i => i.max == null && !known(scores[i.id])))
    if (pending) total = maximum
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
      if (group.items.some(i => parts[group.id].values[i.id] < i.max * gate.fraction)) blocked.push(group.name)
    } else if (gate.min != null ? amount < gate.min : amount <= gate.above) {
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
          if ((course.strictScale || mode === 'strict') ? total > min : total >= min) grade = value
        }
        if (course.uncertain?.some(([lo, hi]) => total > lo && total <= hi)) grade = null
      }
    }
  }
  return {parts, total, grade, blocked}
}

export function projection(course, route, scores) {
  return {
    earned: evaluate(course, route, scores),
    low: evaluate(course, route, scores, 'trend'),
    high: evaluate(course, route, scores, 'trend', true),
    perfect: evaluate(course, route, scores, 'perfect', true)
  }
}

export function fieldsFor(group) {
  if (group.pool) return [
    {key: group.id + '.points', label: 'Zdobyte punkty', max: group.pool},
    {key: group.id + '.played', label: 'Pula ocenionych aktywności', max: group.pool}
  ]
  return group.items.flatMap(item => item.factors
    ? item.factors.map((label, index) => ({key: factorKey(item.id, index), label: item.label + ' · ' + label, max: 1, percentBase: 1}))
    : [{key: item.id, label: item.label, max: item.max ?? group.cap, percentBase: item.max, unit: group.unit}])
}

export function validateScores(course, scores) {
  if (!scores || typeof scores !== 'object' || Array.isArray(scores)) throw Error('Niepoprawna lista wyników.')
  const fields = course.groups.flatMap(fieldsFor)
  for (const [id, label] of course.counters ?? []) fields.push({key: counterKey(id), label, integer: true})
  for (const [key, value] of Object.entries(scores)) {
    const field = fields.find(f => f.key === key)
    if (!field || !known(value) || value < 0 || (field.max != null && value > field.max) || (field.integer && !Number.isInteger(value))) {
      throw Error('Niepoprawny wynik: ' + (field?.label ?? key))
    }
  }
  for (const g of course.groups) {
    if (g.pool && scores[g.id + '.points'] > scores[g.id + '.played']) throw Error('Zdobyte punkty przekraczają ocenioną pulę.')
    if (g.cap && sum(fieldsFor(g).map(f => scores[f.key] ?? 0)) > g.cap) throw Error('Przekroczono limit grupy: ' + g.name)
  }
}
