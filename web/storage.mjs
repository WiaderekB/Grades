import {validateScores} from './engine.mjs'

const KEY = 'grades.journal.v1'
export const recordId = (semester, course) => semester + '/' + course
export const blank = () => ({version: 1, records: {}})

export function validate(data, catalog) {
  if (data?.version !== 1 || !data.records || typeof data.records !== 'object' || Array.isArray(data.records)) {
    throw Error('Ten plik nie jest kopią Grades w wersji 1.')
  }
  for (const [id, record] of Object.entries(data.records)) {
    const [semesterId, courseId] = id.split('/')
    const semester = catalog.semesters.find(s => s.id === semesterId)
    if (id !== recordId(semesterId, courseId) || !semester?.courses.includes(courseId)) throw Error('Nieznany przedmiot: ' + id)
    const course = catalog.courses[courseId]
    if (!record || !course.routes.some(r => r.id === record.route)) throw Error('Nieznana ścieżka: ' + id)
    validateScores(course, record.scores)
  }
  return data
}

export function read(catalog) {
  const raw = localStorage.getItem(KEY)
  return raw == null ? blank() : validate(JSON.parse(raw), catalog)
}
export function write(data, catalog) {
  validate(data, catalog)
  localStorage.setItem(KEY, JSON.stringify(data))
}
export function mergeBackup(current, backup, replace) {
  const merged = structuredClone(current)
  let conflicts = 0
  for (const [id, added] of Object.entries(backup.records)) {
    const existing = merged.records[id]
    if (!existing) { merged.records[id] = structuredClone(added); continue }
    if (existing.route !== added.route) {
      conflicts++
      if (replace) existing.route = added.route
    }
    for (const [key, value] of Object.entries(added.scores)) {
      if (Object.hasOwn(existing.scores, key) && existing.scores[key] !== value) {
        conflicts++
        if (!replace) continue
      }
      existing.scores[key] = value
    }
  }
  return {merged, conflicts}
}
