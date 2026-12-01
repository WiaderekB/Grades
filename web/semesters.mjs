export function currentSemester(boards, today = new Intl.DateTimeFormat('sv-SE',{
  timeZone:'Europe/Warsaw',year:'numeric',month:'2-digit',day:'2-digit'
}).format(new Date())) {
  const ordered = [...boards].sort((a,b) => a.start.localeCompare(b.start))
  return ordered.find(s => s.start <= today && today <= s.end)
    ?? ordered.filter(s => s.end < today).at(-1) ?? ordered[0]
}
