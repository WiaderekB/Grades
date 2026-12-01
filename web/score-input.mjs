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
