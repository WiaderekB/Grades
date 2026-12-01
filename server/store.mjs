import {JournalDatabase} from './database.mjs'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {blank, validate, recordId} from '../web/storage.mjs'
import {projection, fieldsFor, counterKey} from '../web/engine.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
export class Problem extends Error {
  constructor(status, message) { super(message); this.status = status }
}
export function need(value, message, status = 400) {
  if (!value) throw new Problem(status, message)
}
function validKey(key) {
  return typeof key === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(key) && !(key in Object.prototype)
}
function parseYaml(yaml, mode = 'course') {
  need(typeof yaml === 'string' && yaml.trim() && Buffer.byteLength(yaml) <= 128000, 'Podaj YAML do 128 kB.')
  const child = spawnSync('ruby', [join(root, 'server/catalog.rb'), mode],
    {input:yaml, encoding:'utf8', timeout:4000, maxBuffer:2_000_000})
  need(child.status === 0, child.stderr?.trim().slice(0,400) || 'Nie udało się odczytać YAML.')
  return JSON.parse(child.stdout)
}
function seed() {
  const semesters = parseYaml(readFileSync(join(root,'config/semesters.yml'),'utf8'), 'semesters')
  const sources = {}, courses = {}
  for (const id of new Set(semesters.flatMap(s => s.courses))) {
    sources[id] = readFileSync(join(root,'config/courses', id + '.yml'),'utf8')
    courses[id] = parseYaml(sources[id])
  }
  return {catalog:{semesters, courses}, sources, journal:blank()}
}
function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return !Number.isNaN(date.valueOf()) && date.toISOString().startsWith(value)
}
export function courseDetails(state, semester, id) {
  const board = state.catalog.semesters.find(s => s.id === semester)
  need(board?.courses.includes(id), 'Brak przedmiotu na tej tablicy.', 404)
  const course = state.catalog.courses[id]
  const record = state.journal.records[recordId(semester,id)] ?? {scores:{},route:course.routes[0].id}
  const fields = course.groups.flatMap(group => fieldsFor(group, record.scores))
  for (const [k,label] of course.counters ?? []) fields.push({key:counterKey(k),label,integer:true})
  const forecasts = course.routes.map(r => ({id:r.id,name:r.name,...projection(course,r,record.scores)}))
  return {revision:state.revision, course, record, fields, forecasts}
}
export class Store {
  constructor(path, options) {
    this.grading = parseYaml(readFileSync(join(root,'config/grading.yml'),'utf8'), 'semesters')
    this.database = new JournalDatabase(path,seed,options)
  }
  close() { this.database.db.close() }
  read() {
    const state = this.database.load()
    for (const course of Object.values(state.catalog.courses)) {
      course.scale = this.grading.scale
      course.maximum = this.grading.maximum
    }
    return state
  }
  change(revision, edit) {
    need(Number.isSafeInteger(revision), 'Podaj revision z ostatniego odczytu.', 428)
    const before = this.read()
    const state = structuredClone(before)
    need(state.revision === revision, 'Dane zmieniły się na innym urządzeniu. Odśwież i ponów zapis.',409)
    edit(state)
    try { validate(state.journal, state.catalog) }
    catch (e) { throw new Problem(422, 'Konfiguracja lub wyniki wymagają poprawy. ' + e.message) }
    state.revision = this.database.save(before,state,new Problem(409,'Nowsza wersja danych. Odśwież tablicę.'))
    return state
  }
  semester(id, data) {
    return this.change(data.revision, state => {
      need(validKey(id) && typeof data.name === 'string' && data.name.trim() && typeof data.year === 'string' && data.year.trim(), 'Podaj ID, nazwę i rok akademicki.')
      need(validDate(data.start) && validDate(data.end) && data.start <= data.end, 'Sprawdź zakres dat.')
      const boards = state.catalog.semesters
      need(!boards.some(s => s.id !== id && s.start <= data.end && s.end >= data.start), 'Daty nachodzą na inny semestr.')
      const existing = boards.find(s => s.id === id)
      const board = {id, name:data.name.trim(), year:data.year.trim(), start:data.start, end:data.end, courses:existing?.courses ?? []}
      if (existing) Object.assign(existing,board)
      else boards.push(board)
      boards.sort((a,b) => a.start.localeCompare(b.start))
    })
  }
  course(id, data) {
    return this.change(data.revision, state => {
      need(validKey(id), 'Niepoprawne ID przedmiotu.')
      const boards = state.catalog.semesters
      need(Array.isArray(data.semesters) && data.semesters.length && data.semesters.every(k => boards.some(s => s.id === k)), 'Wybierz semestr.')
      const course = parseYaml(data.yaml)
      state.catalog.courses[id] = course
      state.sources[id] = data.yaml
      for (const board of boards) {
        const keep = data.semesters.includes(board.id)
        const record = state.journal.records[recordId(board.id,id)]
        if (record && !course.routes.some(r => r.id === record.route)) record.route = course.routes[0].id
        if (!keep && state.journal.records[recordId(board.id,id)]) {
          throw new Problem(409,'Ta tablica ma zapisane wyniki. Zachowaj przypisanie lub usuń przedmiot razem z wynikami.')
        }
        if (keep && !board.courses.includes(id)) board.courses.push(id)
        if (!keep) board.courses = board.courses.filter(k => k !== id)
      }
    })
  }
  remove(id, data) {
    return this.change(data.revision,state => {
      need(Object.hasOwn(state.catalog.courses,id), 'Nie znaleziono przedmiotu.',404)
      need(data.confirm === id, 'Potwierdź usunięcie identyfikatorem przedmiotu.')
      for (const board of state.catalog.semesters) {
        board.courses = board.courses.filter(k => k !== id)
        delete state.journal.records[recordId(board.id,id)]
      }
      delete state.catalog.courses[id]
      delete state.sources[id]
    })
  }
  scores(board, id, data) {
    return this.change(data.revision, state => {
      const {record} = courseDetails(state,board,id)
      need(data.scores && typeof data.scores === 'object' && !Array.isArray(data.scores), 'Brakuje mapy scores.')
      const scores = {...record.scores}
      for (const [key,value] of Object.entries(data.scores)) {
        need(!(key in Object.prototype), 'Nieznany klucz.')
        if (value === null) delete scores[key]
        else scores[key] = value
      }
      state.journal.records[recordId(board,id)] = {...record,scores}
    })
  }
}
