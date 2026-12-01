import {DatabaseSync} from 'node:sqlite'
import {readFileSync, mkdirSync, statSync} from 'node:fs'
import {dirname} from 'node:path'

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
const empty = () => ({catalog:{semesters:[],courses:{}},sources:{},journal:{version:1,records:{}}})

// Row specifications are internal constants. Only the values come from the client.
const tables = [
  ['semesters', ['id'], ['name','year','start','end']],
  ['courses', ['id'], ['yaml','definition']],
  ['semester_courses', ['semester','course'], ['position']],
  ['journal_records', ['semester','course'], ['route']],
  ['scores', ['semester','course','field'], ['points']]
]

function toRows({catalog,sources,journal}) {
  const result = {semesters:[],courses:[],semester_courses:[],journal_records:[],scores:[]}
  for (const board of catalog.semesters) {
    result.semesters.push([board.id,board.name,board.year,board.start,board.end])
    board.courses.forEach((course,i) => result.semester_courses.push([board.id,course,i]))
  }
  for (const [id,course] of Object.entries(catalog.courses)) {
    result.courses.push([id,sources[id],JSON.stringify(course)])
  }
  for (const [id,record] of Object.entries(journal.records)) {
    const [board,course] = id.split('/')
    result.journal_records.push([board,course,record.route])
    for (const [field,points] of Object.entries(record.scores)) result.scores.push([board,course,field,points])
  }
  return result
}

export class JournalDatabase {
  constructor(path, initialState, {requireExisting = false} = {}) {
    const missing = () => Error('Brak istniejącej bazy Grades w ' + path + '. Sprawdź wolumen podłączony do katalogu danych.')
    if (requireExisting && !statSync(path, {throwIfNoEntry:false})?.isFile()) throw missing()
    if (path !== ':memory:') mkdirSync(dirname(path),{recursive:true,mode:0o700})
    this.db = new DatabaseSync(path)
    try {
      this.db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000')
      this.transaction('IMMEDIATE', () => {
        const version = this.db.prepare('PRAGMA user_version').get().user_version
        if (version > 1) throw Error('Baza wymaga nowszej wersji Grades.')
        this.db.exec(schema)
        if (!this.db.prepare('SELECT revision FROM metadata WHERE id=1').get()) {
          const previous = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='workspace'").get()
          const legacy = previous && this.db.prepare('SELECT rev,data FROM workspace WHERE id=1').get()
          if (requireExisting && !legacy) throw missing()
          this.apply(empty(), legacy ? JSON.parse(legacy.data) : initialState())
          this.db.prepare('INSERT INTO metadata VALUES (1,?)').run(legacy?.rev ?? 1)
          if (previous) this.db.exec('DROP TABLE workspace')
        }
        this.db.exec('PRAGMA user_version=1')
      })
    } catch (error) {
      this.db.close()
      throw error
    }
  }
  transaction(mode,work) {
    this.db.exec('BEGIN '+mode)
    try {
      const result = work()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
  load() {
    // All reads share one snapshot even when another process writes concurrently.
    return this.transaction('DEFERRED', () => {
      const state = empty()
      state.revision = this.db.prepare('SELECT revision FROM metadata WHERE id=1').get().revision
      const boards = this.db.prepare('SELECT * FROM semesters ORDER BY start,id').all()
      const index = new Map(boards.map(s => [s.id,{...s,courses:[]}]))
      state.catalog.semesters = [...index.values()]
      for (const row of this.db.prepare('SELECT * FROM semester_courses ORDER BY semester,position').all()) {
        index.get(row.semester).courses.push(row.course)
      }
      for (const row of this.db.prepare('SELECT * FROM courses').all()) {
        state.sources[row.id] = row.yaml
        state.catalog.courses[row.id] = JSON.parse(row.definition)
      }
      for (const row of this.db.prepare('SELECT * FROM journal_records').all()) {
        state.journal.records[row.semester+'/'+row.course] = {route:row.route,scores:{}}
      }
      for (const row of this.db.prepare('SELECT * FROM scores').all()) {
        state.journal.records[row.semester+'/'+row.course].scores[row.field] = row.points
      }
      return state
    })
  }
  apply(before, after) {
    const from = toRows(before), to = toRows(after)
    for (const [table, keys, values] of tables) {
      const lookup = rows => new Map(rows.map(row => [JSON.stringify(row.slice(0,keys.length)),row]))
      const old = lookup(from[table]), next = lookup(to[table])
      const columns = [...keys,...values].join(',')
      const update = values.map(v => v+'=excluded.'+v).join(',')
      const placeholders = [...keys,...values].map(() => '?').join(',')
      const upsert = this.db.prepare('INSERT INTO '+table+' ('+columns+') VALUES ('+placeholders+') ON CONFLICT ('+keys.join(',')+') DO UPDATE SET '+update)
      for (const [id,row] of next) {
        const previous = old.get(id)
        if (!previous || row.some((value,i) => value !== previous[i])) upsert.run(...row)
      }
      const remove = this.db.prepare('DELETE FROM '+table+' WHERE '+keys.map(k=>k+'=?').join(' AND '))
      for (const [id,row] of old) if (!next.has(id)) remove.run(...row.slice(0,keys.length))
    }
  }
  save(before,after,conflict) {
    return this.transaction('IMMEDIATE', () => {
      const change = this.db.prepare('UPDATE metadata SET revision=revision+1 WHERE id=1 AND revision=?').run(before.revision)
      if (!change.changes) throw conflict
      this.apply(before,after)
      return before.revision+1
    })
  }
}
