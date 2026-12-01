import {randomBytes, createHash, timingSafeEqual} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {extname, resolve, sep} from 'node:path'
import {need, courseDetails} from './store.mjs'
import {rpc, protocols} from './mcp.mjs'

const types = {'.html':'text/html; charset=utf-8','.css':'text/css','.mjs':'text/javascript','.js':'text/javascript','.svg':'image/svg+xml','.png':'image/png','.webmanifest':'application/manifest+json'}
const digest = value => createHash('sha256').update(value).digest()
const equal = (a,b) => typeof a === 'string' && typeof b === 'string' && timingSafeEqual(digest(a),digest(b))
const json = (body,status=200,headers={}) => new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store',...headers}})
const ttl = 12 * 60 * 60 * 1000
export function makeHandler({store,dist,username,password,token,origin}) {
  need(username && password, 'Ustaw GRADES_USER i GRADES_PASSWORD w .env.')
  const base = new URL(origin)
  const secure = base.protocol === 'https:'
  need(secure || ['localhost','127.0.0.1','[::1]'].includes(base.hostname), 'Adres publiczny wymaga HTTPS.')
  const sessions = new Map(), attempts = new Map()
  function prune(map,now) { for (const [k,v] of map) if (v.until <= now) map.delete(k) }
  return async function handle(request, peer='local') {
    try {
      const url = new URL(request.url), p = url.pathname, method = request.method
      const now = Date.now()
      const originHeader = request.headers.get('origin')
      if (originHeader && originHeader !== base.origin) return json({error:'Niedozwolone pochodzenie.'},403)
      if (p === '/health' && method === 'GET') return json({ok:true})
      if (!p.startsWith('/api/') && p !== '/mcp') {
        need(method === 'GET' || method === 'HEAD','Niedozwolona metoda.',405)
        const path = resolve(dist,'.'+(p === '/' ? '/index.html' : decodeURIComponent(p)))
        need(path.startsWith(resolve(dist)+sep) && types[extname(path)], 'Brak zasobu.',404)
        const bytes = await readFile(path).catch(() => null)
        need(bytes,'Brak zasobu.',404)
        return new Response(method === 'HEAD' ? null : bytes,{headers:{'Content-Type':types[extname(path)],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff',
          'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}})
      }
      async function body() {
        need(request.headers.get('content-type')?.split(';')[0] === 'application/json','Wymagany JSON.',415)
        const raw = await request.text()
        need(Buffer.byteLength(raw) <= 1024*1024,'Za duże żądanie.',413)
        try { const data = JSON.parse(raw); if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error(); return data }
        catch { throw Object.assign(Error('Niepoprawny JSON.'),{status:400}) }
      }
      const sid = request.headers.get('cookie')?.match(/(?:^|;\s*)grades_session=([a-f0-9]{64})(?:;|$)/)?.[1]
      const cookie = (v,seconds) => 'grades_session='+v+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+seconds+(secure?'; Secure':'')
      prune(sessions,now)
      if (method === 'POST' && p === '/api/login') {
        prune(attempts,now)
        const bucket = attempts.get(peer) ?? {count:0,until:now+600000}
        need(bucket.count < 12,'Zbyt wiele prób. Spróbuj za 10 minut.',429)
        const data = await body()
        if (!equal(data.username,username) || !equal(data.password,password)) {
          bucket.count++; attempts.set(peer,bucket); return json({error:'Niepoprawny login lub hasło.'},401)
        }
        attempts.delete(peer); sessions.delete(sid)
        const key = randomBytes(32).toString('hex')
        sessions.set(key,{until:now+ttl})
        return json({username,until:now+ttl},200,{'Set-Cookie':cookie(key,ttl/1000)})
      }
      const auth = request.headers.get('authorization')
      const bearer = Boolean(token && equal(auth,'Bearer '+token))
      need(p === '/mcp' || auth ? bearer : sessions.has(sid),'Wymagane logowanie.',401)
      if (p === '/mcp') {
        need(method === 'POST','Obsługiwane są wywołania POST.',405)
        const version = request.headers.get('mcp-protocol-version')
        need(!version || protocols.includes(version),'Nieobsługiwana wersja MCP.')
        const msg = await body(), reply = rpc(msg,store)
        return reply ? json(reply) : new Response(null,{status:202})
      }
      if (method === 'POST' && p === '/api/logout') {
        await body(); sessions.delete(sid)
        return json({ok:true},200,{'Set-Cookie':cookie('',0)})
      }
      if (method === 'GET' && p === '/api/state') return json({...store.read(),username,until:sessions.get(sid)?.until ?? null})
      if (method === 'GET' && p === '/api/semesters') {
        const {catalog,revision} = store.read()
        return json({revision,semesters:catalog.semesters})
      }
      const item = p.match(/^\/api\/semesters\/([\w-]+)\/courses\/([\w-]+)(\/scores)?$/)
      if (item && method === 'GET' && !item[3]) return json(courseDetails(store.read(),item[1],item[2]))
      if (item && method === 'PATCH' && item[3]) return json(store.scores(item[1],item[2],await body()))
      const board = p.match(/^\/api\/semesters\/([\w-]+)$/)
      if (board && method === 'PUT') return json(store.semester(board[1],await body()))
      const course = p.match(/^\/api\/courses\/([\w-]+)$/)
      if (course && method === 'PUT') return json(store.course(course[1],await body()))
      if (course && method === 'DELETE') return json(store.remove(course[1],await body()))
      if (p === '/api/journal' && method === 'PUT') {
        const data = await body()
        return json(store.change(data.revision,state => {state.journal = data.journal}))
      }
      return json({error:'Brak zasobu.'},404)
    } catch (e) {
      if (!e.status) console.error('Grades:',e.message)
      return json({error:e.status ? e.message : 'Błąd serwera.'},e.status ?? 500)
    }
  }
}
