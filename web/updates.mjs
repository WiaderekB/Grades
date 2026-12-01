// A waiting worker already has the complete shell cached. Each tab chooses
// when to reload, so updating on a phone cannot discard an open desktop form.
export function setupUpdates(browser = window) {
  const {document, navigator, location} = browser
  const panel = document.querySelector('#update-banner')
  const apply = document.querySelector('#update-apply')
  const check = document.querySelector('#update-check')
  const status = document.querySelector('#update-status')
  const workers = navigator.serviceWorker
  if (!workers) {
    check.disabled = true
    status.textContent = 'Aktualizacje PWA są niedostępne w tej przeglądarce.'
    return
  }

  let controller = workers.controller
  let registration, connecting, lastCheck = 0, requested = false, reloadReady = false
  function ready() {
    panel.hidden = false
    apply.disabled = false
    check.textContent = 'Zastosuj aktualizację'
    status.textContent = 'Nowa wersja jest gotowa.'
  }
  function watch(worker) {
    if (!worker) return
    const inspect = () => {
      if (worker.state === 'installed' && workers.controller) ready()
      if (worker.state === 'redundant' && !registration.waiting && !reloadReady) {
        requested = false
        panel.hidden = true
        check.textContent = 'Sprawdź aktualizacje'
        status.textContent = 'Nie udało się pobrać aktualizacji. Spróbuj ponownie.'
      }
      if (worker.state === 'activated' && !reloadReady && panel.hidden) status.textContent = 'PWA jest aktualna.'
    }
    worker.addEventListener('statechange', inspect)
    inspect()
  }
  function connect() {
    if (!connecting) connecting = workers.register('/sw.js', {updateViaCache:'none'}).then(reg => {
      registration = reg
      reg.addEventListener('updatefound', () => watch(reg.installing))
      watch(reg.installing)
      if (reg.waiting && workers.controller) ready()
      return reg
    }).catch(error => { connecting = null; throw error })
    return connecting
  }
  async function checkVersion(manual = false) {
    if (check.disabled) return
    if (!manual && Date.now() - lastCheck < 60000) return
    lastCheck = Date.now()
    check.disabled = true
    try {
      const reg = await connect()
      if (manual) status.textContent = 'Sprawdzanie…'
      if (!reg.waiting && !reloadReady && !reg.installing) await reg.update()
      if (reloadReady || reg.waiting) ready()
      else if (manual) status.textContent = reg.installing ? 'Pobieranie wersji…' : 'PWA jest aktualna.'
    } catch {
      status.textContent = 'Nie udało się sprawdzić aktualizacji. Sprawdź połączenie i spróbuj ponownie.'
    } finally { check.disabled = false }
  }
  function activate() {
    if (reloadReady) { location.reload(); return }
    if (!registration?.waiting) { void checkVersion(true); return }
    requested = true
    apply.disabled = true
    status.textContent = 'Stosowanie aktualizacji…'
    registration.waiting.postMessage({type:'ACTIVATE_UPDATE'})
  }
  workers.addEventListener('controllerchange', () => {
    const previous = controller
    controller = workers.controller
    if (!previous || !controller || previous === controller) return
    reloadReady = true
    if (requested && !document.querySelector('#detail[open], #manage[open]')) location.reload()
    else ready()
  })
  apply.onclick = activate
  check.onclick = () => reloadReady || registration?.waiting ? activate() : checkVersion(true)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void checkVersion()
  })
  browser.addEventListener('online', () => void checkVersion(true))
  browser.setInterval(() => { if (!document.hidden) void checkVersion() }, 60 * 60 * 1000)
  void checkVersion()
}
