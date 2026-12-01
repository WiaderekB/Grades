import {createServer} from 'node:http'
import {resolve, dirname} from 'node:path'
import {mkdirSync, openSync, closeSync} from 'node:fs'
import {Store} from './store.mjs'
import {makeHandler} from './http.mjs'

const databasePath = resolve(process.env.GRADES_DATA_DIR || 'data', 'grades.sqlite')
if (process.argv.includes('--init-db')) {
  mkdirSync(dirname(databasePath), {recursive:true})
  // Exclusive creation also protects an existing volume if initialization is retried.
  closeSync(openSync(databasePath, 'wx', 0o600))
  new Store(databasePath).close()
  console.log('Utworzono bazę Grades:', databasePath)
  process.exit(0)
}

const port = Number(process.env.PORT || 8080)
const origin = process.env.GRADES_ORIGIN || 'http://localhost:'+port
const handle = makeHandler({store:new Store(databasePath, {requireExisting:process.argv.includes('--existing-db')}),
  dist:resolve('dist'), username:process.env.GRADES_USER,password:process.env.GRADES_PASSWORD,
  token:process.env.GRADES_API_TOKEN,origin})
const server = createServer(async (req,res) => {
  try {
    let size = 0
    const chunks = []
    for await (const chunk of req) {
      size += chunk.length
      if (size > 1024*1024) { res.writeHead(413); res.end(); return }
      chunks.push(chunk)
    }
    const request = new Request(new URL(req.url,origin),{method:req.method,headers:req.headers,
      body:['HEAD','GET'].includes(req.method) ? undefined : Buffer.concat(chunks)})
    const response = await handle(request, req.socket.remoteAddress)
    res.writeHead(response.status,Object.fromEntries(response.headers))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch { if (!res.headersSent) res.writeHead(400); res.end() }
})
server.listen(port,process.env.GRADES_BIND || '127.0.0.1',() => console.log('Grades listening on port',port))
