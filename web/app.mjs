import {projection} from './engine.mjs'
import {recordId, mergeBackup, validate, rebaseJournal} from './storage.mjs'
import {api, cached, remember, lock, pending, queue, clearQueue} from './client.mjs'
import {currentSemester} from './semesters.mjs'
import {openDetail} from './detail.mjs'
import {openManager} from './manager.mjs'
import {escape,number,forecasts,forecastTable} from './view.mjs'

const $ = s=>document.querySelector(s)
const iconPaths = {
  brackets: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-3 16"/>',
  sets: '<ellipse cx="9" cy="12" rx="6" ry="7"/><ellipse cx="15" cy="12" rx="6" ry="7"/>',
  curve: '<path d="M3 19h18M6 22V3m1 12c4 0 3-10 6-10 2 0 1 11 7 11"/>',
  chip: '<rect x="6" y="6" width="12" height="12"/><path d="M9 3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3m-11-6h4v4h-4z"/>',
  cube: '<path d="m3 8 9-5 9 5-9 5zM3 8v9l9 5 9-5V8m-9 5v9"/>',
  lock: '<rect x="5" y="10" width="14" height="11"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M2 19a7 7 0 0 1 14 0m-1-14a3 3 0 0 1 0 6m2 2c3 .4 5 3 5 6"/>'
}
let state, boardId, online=false, expiry, syncing=false, toastTimer
function notify(text) {
  $('#toast').textContent=text
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$('#toast').textContent=''},4000)
}
function locked() {
  clearTimeout(expiry);lock();state=null
  document.querySelectorAll('dialog[open]').forEach(d=>d.close())
  $('#cards').replaceChildren(); $('#detail').replaceChildren(); $('#manage').replaceChildren()
  $('#workspace').hidden=true;$('#login').hidden=false
}
window.addEventListener('grades-locked',locked)
function adopt(data,{fresh=false}={}) {
  state={...data,username:data.username ?? state?.username,until:data.until ?? state?.until}
  if(!state.until || state.until<=Date.now()) {locked();throw Error('Sesja wygasła. Zaloguj się ponownie.')}
  remember(state)
  clearTimeout(expiry);expiry=setTimeout(locked,state.until-Date.now())
  const boards=state.catalog.semesters, current=currentSemester(boards)
  const wanted=fresh ? decodeURIComponent(location.hash.slice(1)) : boardId
  boardId=(boards.find(s=>s.id===wanted) ?? current).id
  $('#semester').replaceChildren(...boards.map(s=>new Option(s.name+' · '+s.year+(s.id===current.id?' (bieżący)':''),s.id,false,s.id===boardId)))
  $('#workspace').hidden=false;$('#login').hidden=true
  render()
}
function visibleJournal() { return pending(state.username)?.draft ?? state.journal }
function render() {
  const {catalog}=state
  const semester=catalog.semesters.find(s=>s.id===boardId)
  $('#semester-title').textContent=semester.name;$('#year').textContent=semester.year
  const queueExists=!!pending(state.username)
  $('#network').textContent=queueExists?'Oczekuje na zapis':online?'Zsynchronizowano':'Offline'
  $('#manage-btn').disabled=!online || queueExists
  const query=$('#search').value.trim().toLocaleLowerCase('pl')
  const ids=semester.courses.filter(id=>{
    const c=catalog.courses[id]
    return [c.code,c.name,c.subtitle].join(' ').toLocaleLowerCase('pl').includes(query)
  })
  const journal=visibleJournal()
  $('#count').textContent=String(ids.length).padStart(2,'0')
  $('#cards').innerHTML=ids.map(id=>{
    const c=catalog.courses[id], scores=journal.records[recordId(boardId,id)]?.scores ?? {}
    const routes=forecasts(c,scores,projection)
    const parts=Object.assign({},...routes.slice().reverse().map(x=>x.result.earned.parts))
    const rows=c.groups.filter(g=>parts[g.id]).map(g=>{
      const part=parts[g.id]
      return '<div class="card-row"><span>'+escape(g.name)+'</span><span class="row-score">'+(part.count || part.total?number(part.total):'—')+
        '<span class="denom">'+(part.limit!=null?' / '+number(part.limit):' pkt')+'</span></span></div>'
    }).join('')
    return '<article class="card"><div class="card-top"><span class="subject-icon"><svg aria-hidden="true" viewBox="0 0 24 24">'+
      (Object.hasOwn(iconPaths,c.icon)?iconPaths[c.icon]:iconPaths.brackets)+'</svg></span><span class="code">'+escape(c.code)+'</span><span class="source">'+
      escape(c.sources.join(' / '))+'</span><span aria-hidden="true">↗</span></div><h3 class="card-name"><button class="opener" data-course="'+escape(id)+'">'+
      escape(c.name)+'</button></h3><div class="rows">'+rows+'</div>'+forecastTable(routes)+'</article>'
  }).join('') || (query?'<p class="empty">Brak pasujących przedmiotów.</p>':'<div class="empty">Ta tablica jest pusta. <button class="button" id="empty-add">Zarządzaj przedmiotami</button></div>')
}
async function refresh(fresh=false) {
  try {
    const data=await api('/api/state')
    online=true;adopt(data,{fresh})
  } catch(e) {
    if(e.status===401) return
    if(e instanceof TypeError && cached()) {online=false;adopt(cached(),{fresh});return}
    throw e
  }
}
async function syncQueue(resolveConflict=false) {
  if(!state || syncing) return
  const user=state.username, saved=pending(user)
  if(!saved) return
  syncing=true
  try {
    const latest=await api('/api/state')
    const {merged,conflicts}=rebaseJournal(saved.base,saved.draft,latest.journal)
    if(conflicts.length && (!resolveConflict || !confirm('Zachować lokalne zmiany w polach: '+conflicts.join(', ')+'?'))) {
      online=true;adopt(latest);notify('Konflikt wyników. Otwórz Dane, aby połączyć zmiany.');return
    }
    validate(merged,latest.catalog)
    const result=await api('/api/journal','PUT',{revision:latest.revision,journal:merged})
    if(JSON.stringify(saved)===JSON.stringify(pending(user))) clearQueue(user)
    online=true;adopt(result);notify('Zsynchronizowano wyniki.')
  } finally {syncing=false}
}
async function saveJournal(base,draft) {
  if(!state) throw Error('Zaloguj się ponownie.')
  const user=state.username
  const waiting=pending(user)
  const current=waiting?.draft ?? state.journal
  const {merged,conflicts}=rebaseJournal(base,draft,current)
  if(conflicts.length && !confirm('Użyć wpisanych wartości w polach: '+conflicts.join(', ')+'?')) throw Error('Zapis anulowany.')
  validate(merged,state.catalog)
  // Persist the edit before making a request. Retrying after a lost response is idempotent.
  queue(user,{base:waiting?.base ?? state.journal,draft:merged})
  render()
  try {await syncQueue(true)}
  catch(e) {
    if(e instanceof TypeError) {online=false;if(state) render();notify('Zapisano na urządzeniu. Synchronizacja po połączeniu.');return}
    throw e
  }
}
$('#cards').onclick=e=>{
  if(e.target.closest('#empty-add')) return $('#manage-btn').click()
  const card=e.target.closest('.card'), id=card?.querySelector('[data-course]').dataset.course
  if(!id) return
  const course=state.catalog.courses[id], key=recordId(boardId,id), base=structuredClone(visibleJournal())
  const record=base.records[key] ?? {route:course.routes[0].id,scores:{}}
  openDetail({course,record,button:card,save:async scores=>{
    const draft=structuredClone(base)
    draft.records[key]={...record,scores}
    await saveJournal(base,draft)
  }})
}
$('#search').oninput=render
$('#semester').onchange=e=>{boardId=e.target.value;history.replaceState(null,'','#'+encodeURIComponent(boardId));$('#search').value='';render()}
$('#manage-btn').onclick=async()=>{
  try {
    await refresh()
    if (!state || !online) return
    openManager(state,boardId,async(path,method,payload)=>{
      const updated=await api(path,method,payload)
      adopt(updated)
      return state
    })
  } catch(e) { notify(e.message) }
}
$('#login-form').onsubmit=async e=>{
  e.preventDefault()
  const f=e.target, button=f.querySelector('button');button.disabled=true
  try {
    await api('/api/login','POST',Object.fromEntries(new FormData(f)))
    f.reset();$('#login-status').textContent='';await refresh(true);await syncQueue()
  } catch(err){$('#login-status').textContent=err.message} finally{button.disabled=false}
}
$('#logout').onclick=async()=>{
  try {await api('/api/logout','POST',{});locked()} catch(e){$('#data-status').textContent=e.message}
}
const dataDialog=$('#data')
$('#data-btn').onclick=()=>{
  $('#import-review').replaceChildren();$('#data-status').textContent=''
  $('#legacy').hidden=!localStorage.getItem('grades.journal.v1')
  $('#server-copy').hidden=$('#sync').hidden=!pending(state.username)
  dataDialog.showModal()
}
dataDialog.querySelector('.close').onclick=()=>dataDialog.close()
$('#sync').onclick=async()=>{try{await syncQueue(true);$('#sync').hidden=!pending(state.username)}catch(e){$('#data-status').textContent=e.message}}
$('#server-copy').onclick=async()=>{
  if (!confirm('Odrzucić zmiany oczekujące na tym urządzeniu i wczytać zapis z serwera?')) return
  try {
    const latest=await api('/api/state')
    clearQueue(latest.username);online=true;adopt(latest)
    $('#sync').hidden=true;$('#server-copy').hidden=true
    $('#data-status').textContent='Wczytano wersję serwera.'
  } catch(e) { $('#data-status').textContent=e.message }
}
$('#export').onclick=()=>{
  const link=document.createElement('a'), url=URL.createObjectURL(new Blob([JSON.stringify(visibleJournal(),null,2)],{type:'application/json'}))
  link.href=url;link.download='grades-'+new Date().toISOString().slice(0,10)+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),2000)
}
async function importJournal(raw) {
  const incoming=validate(JSON.parse(raw),state.catalog)
  const base=structuredClone(visibleJournal())
  const {conflicts}=mergeBackup(base,incoming,false)
  const replace=conflicts>0 && confirm('Zastąpić '+conflicts+' kolidujących wartości danymi z pliku? Anuluj, aby zachować lokalne.')
  await saveJournal(base,mergeBackup(base,incoming,replace).merged)
  $('#data-status').textContent='Zaimportowano wyniki.'
}
$('#import').onchange=async e=>{
  const file=e.target.files[0];e.target.value=''
  if(file) try{await importJournal(await file.text())}catch(err){$('#data-status').textContent=err.message}
}
$('#legacy').onclick=async()=>{try{await importJournal(localStorage.getItem('grades.journal.v1'))}catch(e){$('#data-status').textContent=e.message}}
addEventListener('online',()=>refresh().then(()=>syncQueue()).catch(e=>notify(e.message)))
addEventListener('offline',()=>{online=false;if(state)render()})
addEventListener('focus',()=>{if(state && !document.querySelector('dialog[open]')) refresh().then(()=>syncQueue()).catch(e=>notify(e.message))})
addEventListener('storage',e=>{if(state && e.key?.startsWith('grades.offline.')) render()})
refresh(true).then(()=>syncQueue()).catch(e=>{$('#login-status').textContent=e.message})
if('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>notify('Tryb offline niedostępny.'))
