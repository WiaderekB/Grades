import {projection, fieldsFor, counterKey, validateScores} from './engine.mjs'
import {displayScore, parseScoreEntry} from './score-input.mjs'
import {escape, number, forecastTable, forecasts} from './view.mjs'

const modal = document.querySelector('#detail')
let editor
function fieldRow(field,scores) {
  const numeric = field.integer ? 'numeric' : 'decimal'
  const unit = field.unit === 'percent' ? '%' : field.percentBase != null ? '/ '+number(field.percentBase) : field.integer ? '' : 'pkt'
  const maximum = field.maximumKey ? '<span aria-hidden="true">/</span><input class="maximum-input" type="text" inputmode="decimal"'+
    ' aria-label="'+escape(field.label+' · maksimum punktów')+'" data-maximum placeholder="'+escape(field.defaultMaximum ?? 'Maks.')+
    '" value="'+escape(displayScore(scores[field.maximumKey],{},'points'))+'">' : '<small>'+unit+'</small>'
  return '<div class="ledger-row"><label for="score-'+escape(field.key)+'">'+escape(field.label)+
    (field.maximumKey ? '<small class="field-rate" data-rate="'+escape(field.key)+'"></small>' : '')+'</label><span class="score-box">'+
    '<input id="score-'+escape(field.key)+'" type="text" inputmode="'+numeric+'" data-key="'+escape(field.key)+'" autocomplete="off" placeholder="—" value="'+
    escape(displayScore(scores[field.key],field,'points'))+'">'+maximum+'</span></div>'
}
function routeNotes(course,route) {
  const names = ids => ids.map(id => course.groups.find(g=>g.id===id).name).join(' + ')
  const notes = (route.gates ?? []).map(g => g.each ? names([g.each])+' · każda pozycja ≥ '+number(100*g.fraction)+'%' :
    (g.groups || g.group ? names(g.groups ?? [g.group]) : 'Suma w skali tej ścieżki')+' '+(g.min != null ? '≥ '+number(g.min) : '> '+number(g.above))+' pkt')
  if (route.fixedGrade) notes.push('Ocena po spełnieniu warunków: '+number(route.fixedGrade))
  return notes.length ? '<h4>'+escape(route.name)+'</h4><ul>'+notes.map(n=>'<li>'+escape(n)+'</li>').join('')+'</ul>' : ''
}
function live() {
  const {course,scores} = editor
  const routes = forecasts(course,scores,projection)
  const p = routes[0].result
  const graded = [...editor.fields.keys()].filter(k=>!k.startsWith('counter.') && scores[k] != null).length
  modal.querySelector('[data-total]').textContent = number(p.earned.total)
  modal.querySelector('[data-assessed]').textContent = graded+' / '+editor.fieldCount+' pól'
  modal.querySelector('[data-outlook]').innerHTML = forecastTable(routes)
  for (const rate of modal.querySelectorAll('[data-rate]')) {
    const field = editor.fields.get(rate.dataset.rate)
    const maximum = scores[field.maximumKey] ?? field.defaultMaximum
    const value = scores[field.key]
    rate.textContent = maximum && value != null ? number(value / maximum * 100)+'%' : ''
  }
  for (const note of modal.querySelectorAll('[data-route-points]')) {
    const id = note.dataset.routePoints
    const entries = routes.filter(({result}) => result.earned.parts[id])
    const parts = entries.map(({result}) => result.earned.parts[id])
    note.textContent = parts.some(part => part.limit !== parts[0].limit) ? entries.map(({route,result}) => {
      const part = result.earned.parts[id]
      return route.name+' · '+number(part.total)+' / '+number(part.limit)+' pkt'
    }).join('  ·  ') : ''
  }
  modal.querySelector('[data-bar]').value = p.earned.total
  modal.querySelector('[data-warnings]').textContent = routes.filter(x=>!x.result.perfect.unavailable && x.result.perfect.blocked.length)
    .map(x=>x.route.name+' · niespełniony warunek: '+x.result.perfect.blocked.join(', ')).join(' • ')
}
function setStatus(message) { modal.querySelector('[role=status]').textContent = message }
function dirty() {
  return modal.querySelector('input:invalid') || JSON.stringify(editor.original) !== JSON.stringify(editor.scores)
}
function close() { if (!editor.busy && (!dirty() || confirm('Odrzucić niezapisane zmiany?'))) modal.close() }
export function openDetail({course,record,button,save}) {
  const groups = course.groups.map(g=>({id:g.id,name:g.name,note:g.note,fields:fieldsFor(g)}))
  const fieldCount = groups.reduce((n,g)=>n+g.fields.length,0)
  if (course.counters?.length) groups.push({id:'attendance',name:'Obecność i warunki',fields:course.counters.map(([k,n,limit])=>({
    key:counterKey(k),label:n+(limit != null?' · limit '+limit:''),integer:true}))})
  editor = {course,original:record.scores,scores:{...record.scores},fieldCount,busy:false,save,
    fields:new Map(groups.flatMap(g=>g.fields.map(f=>[f.key,f])))}
  modal.innerHTML = '<header class="dialog-head"><div><p class="meta">'+escape(course.code)+' · '+escape(course.sources.join(' / '))+
    '</p><h2 id="detail-title">'+escape(course.name)+'</h2></div><button class="close" aria-label="Zamknij">×</button></header>'+
    '<div class="detail-scroll"><div class="overview"><div class="total-box"><span>Zdobyte punkty</span><strong><b data-total></b><small> / 100</small></strong>'+
    '<progress data-bar max="100"></progress><small data-assessed></small>'+
    (course.routes.length>1?'<small>'+escape(course.routes[0].name)+'</small>':'')+'</div><section class="path-box"><h3>Prognoza oceny</h3><div data-outlook></div><p class="hint">Tempo bazuje na wynikach z danej części. Dla części bez ocen przyjmujemy średnią tej ścieżki. Pierwsza prognoza pojawi się po wpisaniu wyniku ze znanym maksimum.</p><p data-warnings></p></section></div>'+
    '<div class="ledger-layout"><nav aria-label="Części przedmiotu">'+groups.map((g,i)=>'<button data-jump="'+i+'">'+escape(g.name)+'</button>').join('')+
    '<button data-jump="rules">Zasady zaliczenia</button></nav><div class="ledger"><p class="entry-hint">Wpisz punkty, procent lub wynik z maksimum, np. 12/15. Maksimum możesz podać przed oceną. Wyczyszczenie prawego pola przywraca wartość z zasad przedmiotu.</p>'+
    groups.map((g,i)=>'<section id="group-'+i+'"><h3>'+escape(g.name)+'</h3><p class="route-points" data-route-points="'+escape(g.id)+'"></p>'+g.fields.map(f=>fieldRow(f,record.scores)).join('')+
      (g.note?'<p class="hint">'+escape(g.note)+'</p>':'')+'</section>').join('')+
    '<section id="group-rules"><h3>Zasady zaliczenia</h3><p>'+
    escape(course.scale.map(([n,g])=>number(n)+' pkt → '+number(g)).join(' · '))+'</p>'+course.routes.map(r=>routeNotes(course,r)).join('')+
    '<ul>'+(course.notes ?? []).map(n=>'<li>'+escape(n)+'</li>').join('')+'</ul></section></div></div></div>'+
    '<footer class="dialog-foot"><span class="small" role="status">Wyniki zapisane</span><button class="button primary" id="save" disabled>Zapisz wyniki</button></footer>'
  live()
  const from = button.getBoundingClientRect()
  modal.showModal()
  const to = modal.getBoundingClientRect()
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    modal.animate([{transformOrigin:'top left',transform:'translate('+(from.x-to.x)+'px,'+(from.y-to.y)+'px) scale('+from.width/to.width+','+from.height/to.height+')',opacity:.6},
      {transformOrigin:'top left',transform:'none',opacity:1}],{duration:225,easing:'ease-out'})
  }
}
modal.addEventListener('input',event=>{
  const box = event.target.closest('.score-box')
  if (!box) return
  const input = box.querySelector('[data-key]')
  const maximum = box.querySelector('[data-maximum]')
  const field = editor.fields.get(input.dataset.key)
  input.setCustomValidity('')
  maximum?.setCustomValidity('')
  try {
    const {points, override} = parseScoreEntry(input.value,field,maximum?.value ?? '')
    if (points === undefined) delete editor.scores[field.key]
    else editor.scores[field.key] = points
    if (maximum) {
      if (override === undefined) delete editor.scores[field.maximumKey]
      else editor.scores[field.maximumKey] = override
      if (input.value.includes('/')) maximum.value = String(override ?? field.defaultMaximum).replace('.', ',')
      if (event.target === maximum) input.value = displayScore(points,field,'points')
    }
  } catch(e) { event.target.setCustomValidity(e.message) }
  const save = modal.querySelector('#save')
  try {
    const invalid = modal.querySelector('input:invalid')
    if (invalid) throw Error(invalid.validationMessage)
    validateScores(editor.course,editor.scores)
    live(); save.disabled = !dirty()
    setStatus(save.disabled ? 'Wyniki zapisane' : 'Niezapisane zmiany')
  } catch(e) { save.disabled = true; setStatus(e.message) }
})
modal.addEventListener('focusout', event => {
  const field = editor?.fields.get(event.target.dataset.key)
  if (field?.maximumKey && event.target.validity.valid && !event.target.closest('.score-box').querySelector(':invalid')) {
    event.target.value = displayScore(editor.scores[field.key],field,'points')
  }
})
modal.addEventListener('click',async event=>{
  const button = event.target.closest('button')
  if (!button) return
  if (button.matches('.close')) return close()
  if (button.hasAttribute('data-jump')) return modal.querySelector('#group-'+button.dataset.jump).scrollIntoView({block:'start'})
  if (button.id !== 'save' || editor.busy) return
  editor.busy = true; button.disabled = true
  modal.querySelectorAll('input').forEach(el=>{el.readOnly=true})
  try { await editor.save(editor.scores); modal.close() }
  catch(e) { setStatus(e.message); button.disabled=false }
  finally {editor.busy=false; modal.querySelectorAll('input').forEach(el=>{el.readOnly=false})}
})
modal.addEventListener('cancel',e=>{e.preventDefault();close()})
