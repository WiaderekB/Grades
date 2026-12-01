// The server revision protects both AI and browser writes. Offline edits stay
// attached to the authenticated account and revision on which they were made.
const CACHE = 'grades.session.snapshot.v2'
const PENDING = 'grades.offline.v2.'
export async function api(path,method='GET',data) {
  const response = await fetch(path,{method,headers:data ? {'Content-Type':'application/json'} : {},
    body:data ? JSON.stringify(data) : undefined,cache:'no-store'})
  const result = await response.json()
  if (!response.ok) {
    if (response.status === 401) window.dispatchEvent(new Event('grades-locked'))
    throw Object.assign(Error(result.error ?? 'Nie udało się połączyć.'),{status:response.status})
  }
  return result
}
export function lock() { sessionStorage.removeItem(CACHE) }
export function remember(state) {
  sessionStorage.setItem(CACHE,JSON.stringify(state))
  return state
}
export function cached() {
  const text = sessionStorage.getItem(CACHE)
  if (!text) return null
  const state = JSON.parse(text)
  if (state.until <= Date.now()) { lock(); return null }
  return state
}
export const pending = user => JSON.parse(localStorage.getItem(PENDING+user) || 'null')
export const queue = (user, draft) => localStorage.setItem(PENDING+user,JSON.stringify(draft))
export const clearQueue = user => localStorage.removeItem(PENDING+user)
