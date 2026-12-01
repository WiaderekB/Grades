// The journal stores the original point scale, regardless of the input unit.
export function usesPercent(field, unit) {
  return field.unit === 'percent' || (unit === 'percent' && field.percentBase > 0)
}

export function displayScore(points, field, unit) {
  if (points == null) return ''
  const value = usesPercent(field, unit) ? points * 100 / field.percentBase : points
  return String(Number(value.toPrecision(12))).replace('.', ',')
}

export function parseScore(text, field, unit = 'points') {
  const raw = text.trim()
  if (raw === '') return undefined
  const match = raw.match(/^(\d+(?:[.,]\d+)?|[.,]\d+)\s*(%|pkt)?$/i)
  if (!match) throw Error('Wpisz liczbę, np. 3,5 lub 75%.')
  const value = Number(match[1].replace(',', '.'))
  const suffix = match[2]?.toLowerCase()
  const percent = suffix ? suffix === '%' : usesPercent(field, unit)
  if (percent && !(field.percentBase > 0)) throw Error('To pole wymaga liczby w oryginalnej skali.')
  if (percent && value > 100) throw Error('Procent musi mieścić się w zakresie 0–100.')
  if (field.unit === 'percent' && suffix === 'pkt') throw Error('Wpisz wynik procentowy.')
  const points = percent ? Number((value * field.percentBase / 100).toPrecision(15)) : value
  if (!Number.isFinite(points) || (field.max != null && points > field.max)) {
    throw Error('Wartość przekracza dozwolony zakres.')
  }
  if (field.integer && !Number.isInteger(points)) throw Error('Wpisz liczbę całkowitą.')
  return points
}

export function parseMaximum(text, field) {
  const raw = text.trim()
  if (!raw) return undefined
  if (!/^(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(raw)) throw Error('Podaj dodatnią liczbę punktów.')
  const value = Number(raw.replace(',', '.'))
  if (!Number.isFinite(value) || value <= 0) throw Error('Maksimum musi być większe od zera.')
  if (field.maximumLimit != null && value > field.maximumLimit) throw Error('Maksimum przekracza pulę grupy.')
  return value
}

export function parseScoreEntry(text, field, maximumText) {
  const parts = text.split('/')
  if (parts.length > 2 || (parts.length === 2 && (!field.maximumKey || parts.some(p => !p.trim())))) {
    throw Error('Wpisz wynik i maksimum, np. 12/15.')
  }
  if (!field.maximumKey) return {points: parseScore(text, field)}
  const override = parseMaximum(parts[1] ?? maximumText, field)
  const maximum = override ?? field.defaultMaximum
  const points = parseScore(parts[0], {...field, percentBase: maximum, max: maximum ?? field.maximumLimit})
  return {points, override: override === field.defaultMaximum ? undefined : override}
}
