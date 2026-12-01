import {courseDetails} from './store.mjs'

const boardAndCourse = {semester:{type:'string'}, course:{type:'string'}}
function tool(name,description,properties,required,readOnlyHint) {
  return {name,description,inputSchema:{type:'object',properties,required,additionalProperties:false},annotations:{readOnlyHint}}
}
const tools = [
  tool('list_boards','List semester dates, course IDs and the current data revision.',{},[],true),
  tool('get_course','Read scores, field keys, grading rules and both forecasts for every path.',boardAndCourse,['semester','course'],true),
  tool('update_scores','Update raw points by field key. Use null to clear a score and the revision returned by get_course.',
    {...boardAndCourse,revision:{type:'integer'},scores:{type:'object',additionalProperties:{type:['number','null']}}},
    ['semester','course','revision','scores'],false)
]
export const protocols = ['2025-11-25','2025-06-18','2025-03-26']
export function rpc(message,store) {
  const id = message?.id
  const error = (code,message) => ({jsonrpc:'2.0',id:id ?? null,error:{code,message}})
  if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') return error(-32600,'Invalid Request')
  if (id === undefined) return null
  let result
  switch (message.method) {
    case 'initialize':
      result = {protocolVersion:protocols.includes(message.params?.protocolVersion) ? message.params.protocolVersion : protocols[0],
        capabilities:{tools:{}},serverInfo:{name:'grades',version:'1.0.0'}}
      break
    case 'ping': result = {}; break
    case 'tools/list': result = {tools}; break
    case 'tools/call': {
      const {name,arguments:args = {}} = message.params ?? {}
      if (!tools.some(t => t.name === name)) return error(-32602,'Unknown tool')
      try {
        let data
        if (name === 'list_boards') {
          const state = store.read()
          data = {revision:state.revision, semesters:state.catalog.semesters}
        } else {
          const state = name === 'update_scores' ? store.scores(args.semester,args.course,args) : store.read()
          data = courseDetails(state,args.semester,args.course)
        }
        result = {content:[{type:'text',text:JSON.stringify(data)}]}
      } catch(e) { result = {isError:true,content:[{type:'text',text:e.message}]} }
      break
    }
    default: return error(-32601,'Method not found')
  }
  return {jsonrpc:'2.0',id,result}
}
