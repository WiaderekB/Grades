import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {Store} from '../server/store.mjs'
import {makeHandler} from '../server/http.mjs'
import {currentSemester} from '../web/semesters.mjs'
import {rebaseJournal} from '../web/storage.mjs'

test('authenticated Grades workspace from login through administration, REST and MCP',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'grades-db-')), path=join(dir,'grades.sqlite'), store=new Store(path)
  t.after(()=>{store.close();rmSync(dir,{recursive:true,force:true})})
  const origin='https://grades.example', secret='test-account-password', token='test-api-secret'
  const handle=makeHandler({store,dist:resolve('dist'),username:'student',password:secret,token,origin})
  let cookie
  async function request(url,method='GET',payload,headers={}) {
    return handle(new Request(origin+url,{method,headers:{'content-type':'application/json',...headers},
      body:payload?JSON.stringify(payload):undefined}))
  }
  async function api(url,method,data) {
    const res=await request(url,method,data,{cookie})
    const body=await res.json()
    assert.equal(res.status,200,JSON.stringify(body))
    return body
  }
  assert.equal((await request('/api/state')).status,401)
  assert.equal((await request('/api/login','POST',{username:'student',password:'wrong'})).status,401)
  const login=await request('/api/login','POST',{username:'student',password:secret})
  assert.equal(login.status,200)
  const setCookie=login.headers.get('set-cookie')
  assert.match(setCookie,/HttpOnly/);assert.match(setCookie,/Secure/);cookie=setCookie.split(';')[0]
  assert.equal((await request('/api/state','GET',null,{cookie,origin:'https://other.example'})).status,403)
  const first=await api('/api/state')
  assert.equal(currentSemester(first.catalog.semesters,'2027-02-21').id,'2026Z')
  assert.equal(currentSemester(first.catalog.semesters,'2027-02-22').id,'2026L')
  assert.deepEqual(first.catalog.semesters[1].courses,[])
  const data=await api('/api/semesters/Y','PUT',{name:'Rok 2',year:'2027/2028',start:'2027-10-01',end:'2028-02-20',revision:first.revision})
  const template=first.sources.mat1, spec={revision:data.revision,semesters:['Y','2026L'],yaml:template}
  assert.equal((await request('/api/courses/abc','PUT',{...spec,yaml:'groups: [oops'},{cookie})).status,400)
  const created=await api('/api/courses/abc','PUT',spec)
  const changed=await api('/api/courses/abc','PUT',{...spec,revision:created.revision,yaml:template.replace('name: Matematyka 1','name: Algebra')})
  assert.equal(changed.catalog.courses.abc.name,'Algebra')
  const s=await api('/api/semesters/Y/courses/abc/scores','PATCH',{revision:changed.revision,scores:{K1:8,K2:8}})
  assert.equal((await request('/api/courses/abc','PUT',{...spec,revision:s.revision,yaml:template.replace('prefix: K','prefix: NEW')},{cookie})).status,422)
  assert.equal((await request('/api/journal','PUT',{revision:changed.revision,journal:first.journal},{cookie})).status,409)
  const rpc=(method,params,id=1)=>request('/mcp','POST',{jsonrpc:'2.0',id,method,params},{authorization:'Bearer '+token})
  assert.equal((await request('/mcp','POST',{jsonrpc:'2.0',id:1,method:'ping'},{cookie})).status,401)
  assert.equal((await (await rpc('initialize',{protocolVersion:'2025-11-25'})).json()).result.protocolVersion,'2025-11-25')
  assert.equal((await (await rpc('tools/list',{})).json()).result.tools.length,3)
  assert.equal((await request('/mcp','POST',{jsonrpc:'2.0',method:'notifications/initialized'},{authorization:'Bearer '+token})).status,202)
  const tool=async(name,args)=>(await (await rpc('tools/call',{name,arguments:args})).json()).result
  const courseArgs={semester:'Y',course:'abc'}
  const read=JSON.parse((await tool('get_course',courseArgs)).content[0].text)
  assert.equal(read.forecasts.length,2)
  const update=JSON.parse((await tool('update_scores',{...courseArgs,revision:read.revision,scores:{K2:null,E:0,'max:K1':15,'max:K2':15}})).content[0].text)
  assert.deepEqual(update.record.scores,{K1:8,E:0,'max:K1':15,'max:K2':15})
  assert.equal(update.forecasts[1].perfect.unavailable,true)
  const disk=new Store(path)
  assert.deepEqual(disk.read().journal.records['Y/abc'].scores,update.record.scores)
  assert.equal(update.fields.find(f => f.key === 'K1').percentBase,15)
  const nextBoard=JSON.parse((await tool('get_course',{semester:'2026L',course:'abc'})).content[0].text)
  assert.equal(nextBoard.fields.find(f => f.key === 'K1').percentBase,10)
  assert.deepEqual(nextBoard.record.scores,{})
  disk.close()
  const removed=await api('/api/courses/abc','DELETE',{revision:update.revision,confirm:'abc'})
  assert.equal(removed.catalog.courses.abc,undefined)
  assert.equal(removed.journal.records['Y/abc'],undefined)
  await api('/api/logout','POST',{})
  assert.equal((await request('/api/state','GET',null,{cookie})).status,401)
  assert.equal((await request('/.env')).status,404)
  assert.equal((await request('/catalog.json')).status,404)
})
test('offline reconciliation preserves remote updates and explicit clearing',()=>{
  const make=scores=>({version:1,records:{'S/C':{route:'r',scores}}})
  const {merged,conflicts}=rebaseJournal(make({K1:1,K2:3}),make({K1:2}),make({K1:1,K2:0,L:8}))
  assert.deepEqual(merged,make({K1:2,L:8}))
  assert.deepEqual(conflicts,['S/C / K2'])
})

test('two database connections reject stale writes without dropping a score',t=>{
  const dir=mkdtempSync(join(tmpdir(),'grades-shared-')), path=join(dir,'grades.sqlite')
  const phone=new Store(path), laptop=new Store(path)
  t.after(()=>{phone.close();laptop.close();rmSync(dir,{recursive:true,force:true})})
  const rev=phone.read().revision
  phone.scores('2026Z','apro',{revision:rev,scores:{K1:0}})
  assert.throws(()=>laptop.scores('2026Z','apro',{revision:rev,scores:{K2:8}}),e=>e.status===409)
  laptop.scores('2026Z','apro',{revision:laptop.read().revision,scores:{K2:8}})
  assert.deepEqual(phone.read().journal.records['2026Z/apro'].scores,{K1:0,K2:8})
})

test('legacy database migrates atomically to per-field rows and preserves revision',async t=>{
  const {DatabaseSync}=await import('node:sqlite')
  const dir=mkdtempSync(join(tmpdir(),'grades-migrate-')), path=join(dir,'grades.sqlite')
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const initial=new Store(':memory:'), state=initial.read()
  initial.close()
  state.journal.records['2026Z/mat1']={route:'exam',scores:{K1:0,P1:2.4}}
  delete state.revision
  const previous=new DatabaseSync(path)
  previous.exec('CREATE TABLE workspace(id INTEGER PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL)')
  previous.prepare('INSERT INTO workspace VALUES(1,17,?)').run(JSON.stringify(state))
  previous.close()
  const migrated=new Store(path,{requireExisting:true})
  assert.equal(migrated.read().revision,17)
  assert.deepEqual(migrated.read().journal,state.journal)
  migrated.close()
  const raw=new DatabaseSync(path)
  assert.equal(raw.prepare('SELECT count(*) AS n FROM scores').get().n,2)
  assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(),[])
  raw.close()
})

test('container redeploys reuse the journal and refuse to serve a replacement directory', async t=>{
  const {spawnSync} = await import('node:child_process')
  const {existsSync,writeFileSync} = await import('node:fs')
  const volume=mkdtempSync(join(tmpdir(),'grades-volume-'))
  t.after(()=>rmSync(volume,{recursive:true,force:true}))
  const path=join(volume,'grades.sqlite'), options={requireExisting:true}
  const run = (dir, flag) => spawnSync(process.execPath,['server/index.mjs',flag],{
    env:{...process.env,GRADES_DATA_DIR:dir},encoding:'utf8',timeout:8000
  })
  const failed=run(volume,'--existing-db')
  assert.notEqual(failed.status,0)
  assert.match(failed.stderr,/Brak istniejącej bazy Grades/)
  assert.equal(existsSync(path),false)
  assert.equal(run(volume,'--init-db').status,0)
  const first=new Store(path,options)
  const saved=first.scores('2026Z','apro',{revision:first.read().revision,scores:{K1:8,K2:0}})
  first.close()
  assert.notEqual(run(volume,'--init-db').status,0)
  const second=new Store(path,options)
  assert.deepEqual(second.read(),saved)
  second.close()
  const wrong=join(volume,'other.sqlite')
  writeFileSync(wrong,'')
  assert.throws(()=>new Store(wrong,options),/Brak istniejącej bazy Grades/)
})
