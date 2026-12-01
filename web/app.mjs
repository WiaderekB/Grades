import {projection, fieldsFor, counterKey, validateScores} from './engine.mjs'
import {displayScore, parseScore, usesPercent} from './score-input.mjs'
import {read, write, validate, mergeBackup, recordId} from './storage.mjs'

const $ = selector => document.querySelector(selector)
const escape = text => String(text).replace(/[&<>"']/g, ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch]))
const number = n => new Intl.NumberFormat('pl', {maximumFractionDigits: 2}).format(n)
const grade = n => n == null ? '—' : n.toFixed(1).replace('.', ',')
const iconPaths = {
  brackets: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-13-3 16"/>',
  sets: '<ellipse cx="9" cy="12" rx="6" ry="7"/><ellipse cx="15" cy="12" rx="6" ry="7"/>',
  curve: '<path d="M3 19h18M6 22V3m1 12c4 0 3-10 6-10 2 0 1 11 7 11"/>',
  chip: '<rect x="6" y="6" width="12" height="12"/><path d="M9 3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3m-11-6h4v4h-4z"/>',
  cube: '<path d="m3 8 9-5 9 5-9 5zM3 8v9l9 5 9-5V8m-9 5v9"/>',
  lock: '<rect x="5" y="10" width="14" height="11"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M2 19a7 7 0 0 1 14 0m-1-14a3 3 0 0 1 0 6m2 2c3 .4 5 3 5 6"/>'
}
const arrow = '<svg aria-hidden="true" viewBox="0 0 20 20"><path d="M4 16 15 5M6 5h9v9"/></svg>'
const detail = $('#detail')
const dataDialog = $('#data')
let catalog, journal, semester, editing
let timer

function notify(message) {
  $('#toast').textContent = message
  clearTimeout(timer)
  timer = setTimeout(() => { $('#toast').textContent = '' }, 3000)
}
function getRecord(id, course) {
  return journal.records[recordId(semester.id, id)] ?? {scores: {}, route: course.routes[0].id}
}
function forecastMarkup(result) {
  const {low, high, perfect} = result
  const trend = low.grade === high.grade ? grade(low.grade) : grade(low.grade) + '–' + grade(high.grade)
  return '<div class="forecast"><div class="metric"><span class="grade-label">Obecne tempo</span><strong>' + trend +
    '</strong></div><div class="metric"><span class="grade-label">Od teraz 100%</span><strong>' + grade(perfect.grade) + '</strong></div></div>'
}
function rows(course, route, result) {
  return route.groups.map(id => {
    const group = course.groups.find(g => g.id === id)
    const part = result.earned.parts[id]
    return '<div class="card-row"><span>' + escape(group.name) + '</span><span class="row-score">' +
      (part.count || part.total ? number(part.total) : '—') + '<span class="denom">' +
      (part.limit != null ? ' / ' + number(part.limit) : ' pkt') + '</span></span></div>'
  }).join('')
}
function renderBoard() {
  const words = semester.name.split(' ')
  const last = words.pop()
  $('#semester-title').innerHTML = escape(words.join(' ')) + ' <span class="under">' + escape(last) + '</span>'
  $('#year').textContent = semester.year
  const query = $('#search').value.trim().toLocaleLowerCase('pl')
  const ids = semester.courses.filter(id => {
    const c = catalog.courses[id]
    return [c.code,c.name,c.subtitle].join(' ').toLocaleLowerCase('pl').includes(query)
  })
  $('#count').textContent = String(ids.length).padStart(2, '0')
  $('#cards').innerHTML = ids.map(id => {
    const c = catalog.courses[id], record = getRecord(id, c)
    const route = c.routes.find(r => r.id === record.route)
    const result = projection(c, route, record.scores)
    return '<article class="card"><div class="card-top"><span class="subject-icon"><svg aria-hidden="true" viewBox="0 0 24 24">' +
      (iconPaths[c.icon] ?? iconPaths.brackets) + '</svg></span><span class="code">' + escape(c.code) + '</span><span class="source">' +
      escape(c.sources.join(' / ')) + '</span><span class="arrow">' + arrow + '</span></div><h3 class="card-name"><button class="opener" data-course="' +
      escape(id) + '">' + escape(c.name) + '</button></h3><div class="rows">' + rows(c, route, result) +
      (c.routes.length > 1 ? '<div class="card-tip">↳ ' + escape(route.name) + '</div>' : '') +
      (!c.scale ? '<div class="card-tip">Brak progów ocen</div>' : '') + '</div>' + forecastMarkup(result) + '</article>'
  }).join('') || '<p class="empty">Brak pasujących przedmiotów.</p>'
}
function inputMarkup(field) {
  const value = displayScore(editing.draft.scores[field.key], field, editing.unit)
  let suffix = ''
  if (usesPercent(field, editing.unit)) suffix = '%'
  else if (field.percentBase != null) suffix = ' / ' + number(field.percentBase)
  else if (!field.integer) suffix = ' pkt'
  return '<label class="field"><span>' + escape(field.label) + '</span><span class="numeric">' +
    '<input type="text" inputmode="' + (field.integer ? 'numeric' : 'decimal') +
    '" autocomplete="off" data-key="' + escape(field.key) + '" placeholder="—" value="' +
    value + '"><span>' + suffix + '</span></span></label>'
}
function currentRoute() {
  return editing.course.routes.find(r => r.id === editing.draft.route)
}
function rules(course, route) {
  const lines = [...(course.notes ?? [])]
  if (course.scale && !route.fixedGrade) lines.push('Progi ocen: ' + course.scale.map(([n,g,mode]) =>
    (course.strictScale || mode === 'strict' ? '> ' : '≥ ') + number(n) + ' → ' + grade(g)).join(' · '))
  for (const gate of route.gates ?? []) {
    const names = (gate.groups ?? (gate.group ? [gate.group] : gate.each ? [gate.each] : [])).map(id => course.groups.find(g => g.id === id).name)
    lines.push((names.join(' + ') || 'Suma') + ': ' + (gate.each ? 'każdy wynik ≥ ' + number(gate.fraction * 100) + '%' :
      (gate.min != null ? '≥ ' + number(gate.min) : '> ' + number(gate.above)) + ' pkt'))
  }
  return lines.map(line => '<li>' + escape(line) + '</li>').join('')
}
function renderPreview() {
  const c = editing.course, route = currentRoute()
  const p = projection(c, route, editing.draft.scores)
  const span = (a,b) => number(a) === number(b) ? number(a) : number(a) + '–' + number(b)
  let explanation = 'Przedział obejmuje części, dla których brakuje wyników lub maksimów. Tempo liczymy osobno dla każdej części.'
  if (p.perfect.unavailable) explanation = 'Ta ścieżka jest zamknięta po przystąpieniu do egzaminu.'
  else if (!c.scale) explanation = 'Brakuje regulaminu z progami ocen. Dostępna jest suma zdobytych punktów.'
  else if (p.perfect.blocked.length) explanation = 'Nawet przy 100% pozostaje niespełniony warunek: ' + p.perfect.blocked.join(', ') + '.'
  else if (p.low.grade === null || p.high.grade === null || p.perfect.grade === null) explanation = 'Regulamin nie określa oceny dla co najmniej jednego z tych wyników.'
  $('#preview').innerHTML = forecastMarkup(p) + '<p><b>Zdobyte punkty</b> · ' + number(p.earned.total) + '</p>' +
    (c.scale && !p.perfect.unavailable ? '<p>W obecnym tempie: ' + span(p.low.total,p.high.total) + ' pkt<br>Przy komplecie dalszych punktów: ' + number(p.perfect.total) + ' pkt</p>' : '') +
    '<p class="hint">' + escape(explanation) + '</p>'
}
function renderDetail() {
  const c = editing.course, route = currentRoute()
  let fields = route.groups.map((id, idx) => {
    const g = c.groups.find(x => x.id === id)
    return '<details class="group"' + (idx === 0 ? ' open' : '') + '><summary>' + escape(g.name) +
      '</summary><div class="fields">' + fieldsFor(g).map(inputMarkup).join('') +
      (g.note ? '<p class="hint">' + escape(g.note) + '</p>' : '') + '</div></details>'
  }).join('')
  if (c.counters?.length) fields += '<details class="group"><summary>Obecność i warunki zaliczenia</summary><div class="fields">' +
    c.counters.map(([id,label,max]) => inputMarkup({key:counterKey(id), label:label + (max != null ? ' (limit ' + max + ')' : ''), integer:true})).join('') + '</div></details>'
  detail.innerHTML = '<div class="dialog-head"><div><div class="meta">' + escape(c.code + ' / ' + c.sources.join(' · ')) +
    '</div><h2 id="detail-title">' + escape(c.name + (c.subtitle ? ' · ' + c.subtitle : '')) +
    '</h2></div><button class="close" aria-label="Zamknij">×</button></div><div class="dialog-body"><div class="detail-layout"><div>' +
    (c.routes.length > 1 ? '<label class="route-label">Ścieżka zaliczenia<select id="route">' + c.routes.map(r =>
      '<option value="' + escape(r.id) + '"' + (r.id === route.id ? ' selected' : '') + '>' + escape(r.name) + '</option>').join('') + '</select></label>' : '') +
    (route.groups.some(id => c.groups.find(g => g.id === id).items.some(i => i.max > 0)) ?
      '<label class="route-label">Wpisuj wyniki jako<select id="entry-unit"><option value="points">Punkty</option>' +
      '<option value="percent"' + (editing.unit === 'percent' ? ' selected' : '') + '>Procenty</option></select></label>' : '') +
    fields + '</div><aside class="detail-aside"><h3>Prognoza oceny</h3><div id="preview"></div><details><summary>Zasady zaliczenia</summary><ul class="rules">' +
    rules(c,route) + '</ul></details></aside></div></div><div class="dialog-foot"><span class="small" role="status" id="edit-status">Puste pole oznacza brak wyniku.</span>' +
    '<button id="save" class="button primary">Zapisz wyniki</button></div>'
  renderPreview()
}
function openCourse(button) {
  const id = button.dataset.course, course = catalog.courses[id], original = getRecord(id, course)
  const fields = course.groups.flatMap(fieldsFor)
  for (const [key, label] of course.counters ?? []) fields.push({key:counterKey(key), label, integer:true})
  editing = {id, course, recordKey:recordId(semester.id, id), fields:new Map(fields.map(f => [f.key, f])),
    unit:'points', original:structuredClone(original), draft:structuredClone(original)}
  renderDetail()
  const rect = button.closest('.card').getBoundingClientRect()
  detail.showModal()
  const to = detail.getBoundingClientRect()
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    detail.animate([{transformOrigin:'top left', transform:'translate(' + (rect.left-to.left) + 'px,' + (rect.top-to.top) +
      'px) scale(' + rect.width/to.width + ',' + rect.height/to.height + ')', opacity:.65},
      {transformOrigin:'top left',transform:'none',opacity:1}], {duration:260,easing:'cubic-bezier(.2,.8,.2,1)'})
  }
}
function checkDraft() {
  try {
    const invalid = detail.querySelector('input:invalid')
    if (invalid) throw Error(invalid.validationMessage)
    validateScores(editing.course,editing.draft.scores)
    $('#save').disabled = false
    $('#edit-status').textContent = 'Zapisz, aby zachować zmiany.'
    renderPreview()
    return true
  } catch (e) {
    $('#save').disabled = true
    $('#edit-status').textContent = e.message
    $('#preview').textContent = 'Prognoza wymaga poprawnych wyników.'
    return false
  }
}
function closeDetail() {
  if ((!detail.querySelector('input:invalid') && JSON.stringify(editing.draft) === JSON.stringify(editing.original)) || confirm('Odrzucić niezapisane zmiany?')) detail.close()
}
function saveDraft() {
  if (!checkDraft()) return
  try {
    const latest = read(catalog), id = editing.recordKey
    const old = editing.original, draft = editing.draft
    const next = structuredClone(latest.records[id] ?? old)
    for (const key of new Set([...Object.keys(old.scores), ...Object.keys(draft.scores)])) {
      if (old.scores[key] === draft.scores[key]) continue
      if (next.scores[key] !== old.scores[key] && next.scores[key] !== draft.scores[key] && !confirm('Ten wynik zmieniono w innej karcie. Użyć wpisanej wartości?')) return
      if (draft.scores[key] === undefined) delete next.scores[key]
      else next.scores[key] = draft.scores[key]
    }
    if (draft.route !== old.route) next.route = draft.route
    latest.records[id] = next
    write(latest,catalog)
    journal = latest
    detail.close()
    renderBoard()
    notify('Zapisano wyniki.')
  } catch(e) { $('#edit-status').textContent = 'Zapis nie powiódł się. ' + e.message }
}

detail.addEventListener('input', event => {
  const input = event.target
  if (!input.dataset.key) return
  const key = input.dataset.key
  try {
    const value = parseScore(input.value, editing.fields.get(key), editing.unit)
    if (value === undefined) delete editing.draft.scores[key]
    else editing.draft.scores[key] = value
    input.setCustomValidity('')
  } catch (error) {
    input.setCustomValidity(error.message)
  }
  checkDraft()
})
detail.addEventListener('change', event => {
  if (event.target.id === 'entry-unit') {
    if (!checkDraft()) { event.target.value = editing.unit; return }
    editing.unit = event.target.value
    for (const input of detail.querySelectorAll('input[data-key]')) {
      const field = editing.fields.get(input.dataset.key)
      if (field.percentBase > 0) input.closest('.field').outerHTML = inputMarkup(field)
    }
    return
  }
  if (event.target.id !== 'route') return
  if (!checkDraft()) { event.target.value = editing.draft.route; return }
  editing.draft.route = event.target.value
  renderDetail()
})
detail.addEventListener('click', event => {
  if (event.target.closest('.close')) closeDetail()
  if (event.target.closest('#save')) saveDraft()
})
detail.addEventListener('cancel', event => { event.preventDefault(); closeDetail() })
detail.addEventListener('close', () => {
  const button = [...document.querySelectorAll('.opener')].find(b => b.dataset.course === editing?.id)
  button?.focus({preventScroll:true})
})
$('#cards').addEventListener('click', event => {
  const button = event.target.closest('.card')?.querySelector('.opener')
  if (button) openCourse(button)
})
$('#search').addEventListener('input', renderBoard)
$('#semester').addEventListener('change', event => {
  semester = catalog.semesters.find(s => s.id === event.target.value)
  location.hash = encodeURIComponent(semester.id)
  $('#search').value = ''
  renderBoard()
})
function openData() {
  $('#data-status').textContent = ''
  $('#import-review').replaceChildren()
  dataDialog.showModal()
}
$('#data-btn').onclick = openData
dataDialog.querySelector('.close').onclick = () => dataDialog.close()
$('#export').onclick = () => {
  try {
    const url = URL.createObjectURL(new Blob([JSON.stringify(read(catalog), null, 2)], {type:'application/json'}))
    const link = document.createElement('a')
    link.href = url; link.download = 'grades-' + new Date().toISOString().slice(0,10) + '.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  } catch(e) { $('#data-status').textContent = e.message }
}
$('#import').onchange = async event => {
  const file = event.target.files[0]
  event.target.value = ''
  const review = $('#import-review'), status = $('#data-status')
  review.replaceChildren()
  if (!file) return
  try {
    const backup = validate(JSON.parse(await file.text()),catalog)
    function apply(replace, approved = false) {
      try {
        const {merged, conflicts} = mergeBackup(read(catalog),backup,replace)
        if (conflicts && !approved) {
          status.textContent = 'Różne wartości w ' + conflicts + ' polach. Wybierz wersję dla tych pól.'
          for (const [label, choice] of [['Zachowaj lokalne',false],['Użyj importowanych',true]]) {
            const b = document.createElement('button')
            b.className = 'button'; b.textContent = label; b.onclick = () => apply(choice,true); review.append(b)
          }
          return
        }
        write(merged,catalog); journal = merged; renderBoard(); review.replaceChildren()
        status.textContent = 'Zaimportowano wyniki. Przedmioty: ' + Object.keys(backup.records).length + '.'
      } catch(e) { status.textContent = e.message }
    }
    apply(false)
  } catch(e) { status.textContent = 'Import przerwany. ' + e.message }
}

async function start() {
  const response = await fetch('/catalog.json')
  if (!response.ok) throw Error('Nie udało się wczytać konfiguracji.')
  catalog = await response.json()
  journal = read(catalog)
  semester = catalog.semesters.find(s => s.id === location.hash.slice(1)) ?? catalog.semesters[0]
  $('#semester').replaceChildren(...catalog.semesters.map(s => new Option(s.name + ' · ' + s.year,s.id,false,s.id === semester.id)))
  renderBoard()
  addEventListener('hashchange', () => {
    const selected = catalog.semesters.find(s => s.id === location.hash.slice(1))
    if (selected) { semester = selected; $('#semester').value = selected.id; renderBoard() }
  })
  addEventListener('storage', () => { try { journal = read(catalog); renderBoard() } catch(e) { notify(e.message) } })
  const network = () => { $('#network').textContent = navigator.onLine ? 'Zapis lokalny' : 'Offline' }
  network(); addEventListener('online',network); addEventListener('offline',network)
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => notify('Tryb offline jest niedostępny.'))
}
start().catch(e => { $('#cards').textContent = 'Nie udało się otworzyć tablicy. ' + e.message })
