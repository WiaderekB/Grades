import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {setupUpdates} from '../web/updates.mjs'

const tick = () => new Promise(resolve => setImmediate(resolve))
async function tab(controlled) {
  const workers = new EventTarget(), registration = new EventTarget()
  const document = new EventTarget(), browser = new EventTarget()
  const panel = {hidden:true}, button = {}, check = {}, status = {}
  const nodes = {'#update-banner':panel,'#update-apply':button,'#update-check':check,'#update-status':status}
  document.querySelector = key => nodes[key]
  let reloads = 0, checks = 0
  workers.controller = controlled ? {} : null
  workers.register = async () => registration
  registration.update = async () => { checks++ }
  Object.assign(browser,{document,navigator:{serviceWorker:workers},location:{reload:()=>reloads++},setInterval(){}})
  setupUpdates(browser)
  await tick()
  const takeControl = () => {
    workers.controller = {}
    workers.dispatchEvent(new Event('controllerchange'))
  }
  return {workers,registration,panel,button,check,status,takeControl,reloads:()=>reloads,checks:()=>checks}
}

test('first install and other tabs never force a reload', async () => {
  const first = await tab(false)
  first.takeControl()
  assert.equal(first.panel.hidden,true)
  assert.equal(first.reloads(),0)
  const other = await tab(true)
  other.takeControl()
  assert.equal(other.panel.hidden,false)
  assert.equal(other.reloads(),0)
  other.button.onclick()
  assert.equal(other.reloads(),1)
})

test('manual check and activation wait for completed installation and user choice', async () => {
  const page = await tab(true)
  await page.check.onclick()
  assert.equal(page.checks(),2)
  const worker = new EventTarget()
  page.registration.installing = worker
  page.registration.dispatchEvent(new Event('updatefound'))
  assert.equal(page.panel.hidden,true)
  page.registration.waiting = worker
  worker.state = 'installed'
  worker.dispatchEvent(new Event('statechange'))
  assert.equal(page.panel.hidden,false)
  let message
  worker.postMessage = data => { message = data }
  page.button.onclick()
  assert.equal(message.type,'ACTIVATE_UPDATE')
  assert.equal(page.reloads(),0)
  page.takeControl()
  assert.equal(page.reloads(),1)
})

test('built service worker activates on request and keeps offline journal storage separate', async () => {
  const handlers = {}, deleted = [], assets = []
  let claims = 0, activations = 0
  const self = {addEventListener:(name,fn)=>handlers[name]=fn, location:{origin:'https://grades.example'},
    clients:{claim:async()=>claims++},skipWaiting:async()=>activations++}
  const cache = {addAll:async requests=>assets.push(...requests.map(r=>r.url)),match:async path=>path}
  const caches = {open:async()=>cache,keys:async()=>['grades-shell-old','unrelated-cache'],delete:async key=>deleted.push(key)}
  class Request { constructor(url) { this.url=url } }
  runInNewContext(readFileSync(new URL('../dist/sw.js',import.meta.url),'utf8'),{self,caches,Request,URL})
  let work
  const event = {waitUntil:p=>work=p}
  handlers.install(event)
  await work
  assert.ok(assets.includes('/updates.mjs'))
  assert.equal(activations,0)
  handlers.message({...event,data:{type:'ACTIVATE_UPDATE'}})
  await work
  assert.equal(activations,1)
  handlers.activate(event)
  await work
  assert.deepEqual(deleted,['grades-shell-old'])
  assert.equal(claims,1)
  const fetchEvent = {request:{url:self.location.origin+'/',mode:'navigate',method:'GET'},respondWith:p=>work=p}
  handlers.fetch(fetchEvent)
  assert.equal(await work,'/index.html')
  work = null
  handlers.fetch({...fetchEvent,request:{url:self.location.origin+'/api/state',method:'GET'}})
  assert.equal(work,null)
})
