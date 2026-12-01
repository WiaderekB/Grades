import {escape} from './view.mjs'
const modal = document.querySelector('#manage')
const template = `code: NOWY
name: Nowy przedmiot
sources: [USOS]
groups:
  - id: tests
    name: Kolokwia
    series: {prefix: K, label: Kolokwium, count: 2, max: 50}
routes:
  - id: semester
    name: Zaliczenie semestralne
    groups: [tests]
`
export function openManager(state,semesterId,commit) {
  let tab = 'courses', selected = null, isDirty = false, busy = false
  const choose = fn => {if (!busy && (!isDirty || confirm('Odrzucić zmiany w formularzu?'))) {isDirty=false;fn()}}
  function draw() {
    const {catalog,sources} = state
    const courses = tab === 'courses'
    const list = courses ? Object.entries(catalog.courses).map(([id,c])=>[id,c.code,c.name]) :
      catalog.semesters.map(s=>[s.id,s.year,s.name])
    const selectedItem = list.find(([id])=>id===selected)
    const board = catalog.semesters.find(s=>s.id===selected)
    const field = (label,key,value='',type='text',fixed=false) => '<label>'+label+'<input required type="'+type+'" name="'+key+'" value="'+escape(value)+'" '+(fixed?'readonly':'')+'></label>'
    modal.innerHTML = '<header class="dialog-head"><h2 id="manage-title">Organizacja studiów</h2><button class="close" aria-label="Zamknij">×</button></header>'+
      '<div class="manager-tabs"><button data-tab="courses" aria-pressed="'+courses+'">Przedmioty</button><button data-tab="boards" aria-pressed="'+!courses+'">Semestry</button></div>'+
      '<div class="manage-grid"><aside><button class="button" data-new>＋ '+(courses?'Nowy przedmiot':'Nowy semestr')+'</button>'+
      list.map(([id,code,n])=>'<button class="manage-item" data-id="'+escape(id)+'" aria-current="'+(selected===id)+'"><small>'+escape(code)+'</small>'+escape(n)+'</button>').join('')+'</aside>'+
      '<form><h3>'+escape(selectedItem?.[2] ?? (courses?'Nowy przedmiot':'Nowy semestr'))+'</h3>'+field('Identyfikator','id',selected ?? '','text',!!selectedItem)+
      (courses ? '<fieldset><legend>Tablice semestrów</legend>'+catalog.semesters.map(s=>{
        const checked = selectedItem ? s.courses.includes(selected) : s.id===semesterId
        return '<label><input type="checkbox" name="board" value="'+escape(s.id)+'" '+(checked?'checked':'')+'> '+escape(s.name+' · '+s.year)+'</label>'
      }).join('')+'</fieldset><div class="yaml-label"><label for="yaml">Konfiguracja YAML</label><label class="file-label">Wczytaj plik ↑<input type="file" accept=".yaml,.yml" id="yaml-file"></label></div>'+
        '<textarea id="yaml" name="yaml" required spellcheck="false">'+escape(selectedItem ? sources[selected] : template)+'</textarea>' :
        field('Nazwa','name',board?.name)+field('Rok akademicki','year',board?.year)+field('Od','start',board?.start,'date')+field('Do','end',board?.end,'date'))+
      '<div class="manage-actions"><button class="button primary">Zapisz '+(courses?'przedmiot':'semestr')+'</button>'+
      (courses && selectedItem ? '<button type="button" data-delete>Usuń przedmiot</button>':'')+'</div><p role="status"></p></form></div>'
  }
  async function submit(method,path,data,after) {
    if (busy) return
    busy=true
    const form=modal.querySelector('form')
    form.inert=true
    try {state=await commit(path,method,{...data,revision:state.revision});isDirty=false;after();draw();modal.querySelector('[role=status]').textContent='Zapisano.'}
    catch(e){modal.querySelector('[role=status]').textContent=e.message}
    finally{busy=false;form.inert=false}
  }
  modal.oninput=()=>{isDirty=true}
  modal.onchange=async e=>{
    if (e.target.id!=='yaml-file' || !e.target.files[0]) return
    const file=e.target.files[0]
    if(file.size>128000) {modal.querySelector('[role=status]').textContent='Plik przekracza 128 kB.';return}
    modal.querySelector('#yaml').value=await file.text()
    if (!selected && !modal.querySelector('[name=id]').value) modal.querySelector('[name=id]').value=file.name.replace(/\.ya?ml$/i,'')
    isDirty=true
  }
  modal.onsubmit=e=>{
    e.preventDefault()
    const fd=new FormData(e.target),id=fd.get('id').trim()
    if(!/^[a-zA-Z0-9_-]+$/.test(id)) {modal.querySelector('[role=status]').textContent='ID może zawierać litery, cyfry, _ i -.';return}
    if (!selected && (tab==='courses'? Object.hasOwn(state.catalog.courses,id):state.catalog.semesters.some(s=>s.id===id))) {
      modal.querySelector('[role=status]').textContent='Ten identyfikator już istnieje.';return
    }
    const course=tab==='courses'
    submit('PUT','/api/'+(course?'courses':'semesters')+'/'+id,course ? {yaml:fd.get('yaml'),semesters:fd.getAll('board')} : Object.fromEntries(fd),()=>{selected=id})
  }
  modal.onclick=e=>{
    const b=e.target.closest('button')
    if(!b || busy) return
    if(b.matches('.close')) return choose(()=>modal.close())
    if(b.dataset.tab) return choose(()=>{tab=b.dataset.tab;selected=null;draw()})
    if(b.hasAttribute('data-new')) return choose(()=>{selected=null;draw()})
    if(b.dataset.id) return choose(()=>{selected=b.dataset.id;draw()})
    if(b.hasAttribute('data-delete') && confirm('Usunąć ten przedmiot ze wszystkich tablic razem z jego wynikami?')) {
      submit('DELETE','/api/courses/'+selected,{confirm:selected},()=>{selected=null})
    }
  }
  modal.oncancel=e=>{e.preventDefault();choose(()=>modal.close())}
  selected=state.catalog.semesters.find(s=>s.id===semesterId)?.courses[0] ?? Object.keys(state.catalog.courses)[0]
  draw();modal.showModal()
}
