export const escape = value => String(value ?? '').replace(/[&<>"']/g,ch =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]))
const format = new Intl.NumberFormat('pl', {maximumFractionDigits:2})
export const number = n => format.format(n)
const grade = n => n == null ? '—' : n.toFixed(1).replace('.',',')
export function forecastTable(routes) {
  return '<table class="outlook"><caption class="sr-only">Prognozy ocen końcowych</caption><thead><tr><th>Ścieżka</th><th>Obecne tempo</th><th>Od teraz 100%</th></tr></thead><tbody>'+
    routes.map(({route,result:p}) => {
      const trend = p.pace
        ? '≈ '+grade(p.pace.grade)+'<small>'+number(p.pace.total)+' / 100 pkt'+(p.pace.samples === 1 ? ' · 1 wynik' : '')+'</small>'
        : '<span class="no-pace">Brak danych</span>'
      return '<tr><th scope="row">'+escape(route.name)+(routes.length>1?'<small>'+number(p.earned.total)+' / 100 pkt</small>':'')+'</th>'+(p.perfect.unavailable
        ? '<td colspan="2" class="closed-route">Zamknięta po egzaminie</td>'
        : '<td>'+trend+'</td><td>'+grade(p.perfect.grade)+'</td>')+'</tr>'
    }).join('')+'</tbody></table>'
}
export function forecasts(course,scores,projection) {
  return course.routes.map(route => ({route,result:projection(course,route,scores)}))
}
