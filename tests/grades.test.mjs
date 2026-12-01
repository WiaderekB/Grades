import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {evaluate, projection, validateScores} from '../web/engine.mjs'
import {validate, mergeBackup} from '../web/storage.mjs'

const catalog = JSON.parse(readFileSync(new URL('../dist/catalog.json', import.meta.url)))
const course = id => catalog.courses[id]
function grade(id, scores, routeIndex = 0, mode = 'earned') {
  const c = course(id)
  return evaluate(c, c.routes[routeIndex], scores, mode, true)
}

test('MAT1 exemption, exam boundaries and forfeiture even with a zero exam', () => {
  const scores = {K1:8,K2:8,P:6,P1:3,P2:2,P3:2,P4:2,P5:1}
  assert.equal(grade('mat1',scores,1).grade,4)
  assert.equal(grade('mat1',{...scores,E:30}).grade,2)
  assert.equal(grade('mat1',{...scores,E:0},1).unavailable,true)
  assert.equal(grade('mat1',{K1:10,P:5,E:35.99}).grade,2)
  assert.equal(grade('mat1',{K1:10,P:5,E:36}).grade,3)
  assert.equal(grade('mat1',{'activity.points':4,'counter.abs':3}).parts.activity.total,0)
})
test('MAT2 rescales shared results and checks both independent minima', () => {
  const scores = {K:26,L:48,H:91,E:26}
  assert.equal(grade('mat2',scores).total,55)
  assert.equal(grade('mat2',{...scores,E:25}).grade,2)
  assert.equal(grade('mat2',{K:18,L:34},1).grade,3)
  assert.equal(grade('mat2',{K:26,L:33},1).grade,2)
  assert.equal(grade('mat2',{K:17,L:48},1).grade,2)
  assert.equal(grade('mat2',{K:26,L:48,E:0},1).unavailable,true)
})
test('APRO multiplies components, predicts by category and keeps recorded zero', () => {
  const c = course('apro')
  const s = {K1:10,'L1.f0':1,'L1.f1':0.5,'L2.f0':0,I1:5}
  const out = projection(c,c.routes[0],s)
  assert.equal(out.earned.parts.labs.total,.5)
  assert.equal(out.low.parts.tests.total,20)
  assert.equal(out.perfect.parts.labs.total,8.5)
  assert.equal(out.perfect.parts.tests.total,30)
  assert.equal(grade('apro',{I1:0,I2:7},0,'perfect').grade,2)
})
test('unobserved groups give a range, discretionary unbounded bonuses stay earned', () => {
  const c = course('potec')
  const p = projection(c,c.routes[0],{L1:2,L2:4,B1:3})
  assert.equal(p.low.total,9)
  assert.equal(p.high.total,100)
  assert.equal(p.perfect.total,100)
  assert.equal(grade('potec',{K1:20,K2:20,L1:51}).grade,5)
})
test('SPIN bonus cannot clear base minimum and attendance overrides scores', () => {
  const s = {P1:20,P2:20,D:9,B:10}
  assert.equal(grade('spin',s).grade,2)
  assert.equal(grade('spin',{...s,D:10}).grade,3.5)
  assert.equal(grade('spin',{'counter.abs':1},0,'perfect').grade,2)
})
test('WCYB fails a single subminimum despite high total', () => {
  assert.equal(grade('wcyb',{L1:3.9},0,'perfect').grade,2)
  assert.equal(grade('wcyb',{L1:4},0,'perfect').grade,5)
})
test('PAPIN uses the common scale with unknown item maxima', () => {
  const result = grade('papin',{Z1:2,Z2a:2})
  assert.equal(result.total,4)
  assert.equal(result.grade,2)
  assert.equal(grade('papin',{Z1:2,Z2a:2},0,'perfect').total,100)
})
test('every configured route has attainable finite totals and conservative bounds', () => {
  for (const c of Object.values(catalog.courses)) for (const route of c.routes) {
    const {earned,low,high,perfect} = projection(c,route,{})
    assert.equal(earned.total,0)
    assert.ok(low.total <= high.total && high.total <= perfect.total)
    if (c.scale) assert.equal(perfect.grade, route.fixedGrade ?? 5)
  }
})
test('backups preserve missing vs zero, validate ranges and merge disjoint keys', () => {
  const make = scores => ({version:1,records:{'2026Z/apro':{route:'semester',scores}}})
  const current = make({K1:0,I1:1}), incoming = make({K1:2,K2:4})
  assert.equal(mergeBackup(current,incoming,false).conflicts,1)
  assert.deepEqual(mergeBackup(current,incoming,false).merged,make({K1:0,I1:1,K2:4}))
  assert.deepEqual(mergeBackup(current,incoming,true).merged,make({K1:2,I1:1,K2:4}))
  assert.throws(() => validate(make({K1:22}),catalog))
  assert.throws(() => validate(make({bad:0}),catalog))
  assert.throws(() => validateScores(course('apro'),{'activity.points':5,'activity.played':3}))
})

test('partial activity pools preserve zero and do not invent a success rate', () => {
  const c = course('mat1')
  const pool = scores => {
    const p = projection(c, c.routes[0], scores)
    return [p.earned.parts.activity.count, p.low.parts.activity.total, p.high.parts.activity.total]
  }
  assert.deepEqual(pool({'activity.points': 2}), [1, 2, 4])
  assert.deepEqual(pool({'activity.points': 0}), [1, 0, 4])
  assert.deepEqual(pool({'activity.played': 3}), [0, 0, 4])
  assert.deepEqual(pool({'activity.points': 0, 'activity.played': 3}), [1, 0, 0])
  assert.deepEqual(pool({'activity.points': 1.5, 'activity.played': 3}), [1, 2, 2])
})

test('semester input scales preserve both MAT2 weights and exemption gates', () => {
  const scores = {K:36,'max:K':52,L:34}
  validateScores(course('mat2'),scores)
  assert.deepEqual(grade('mat2',scores),grade('mat2',{K:18,L:34}))
  assert.deepEqual(grade('mat2',scores,1),grade('mat2',{K:18,L:34},1))
  assert.equal(grade('mat2',{'max:E':70},1).unavailable,undefined)
  assert.throws(() => validateScores(course('mat2'),{K:12,'max:K':11}))
  assert.throws(() => validateScores(course('mat2'),{'max:H':20}))
  assert.throws(() => validateScores(course('mat2'),{'max:K':0}))
  const lab = {'L1.f0':12,'max:L1.f0':15,'L1.f1':5,'max:L1.f1':10}
  validateScores(course('apro'),lab)
  assert.equal(grade('apro',lab).parts.labs.total,.4)
})

test('the common passing grade starts at 51 points inclusive', () => {
  const scores = {K1:10,K2:16.13,I2:8}
  for (const project of [15.87,16.37,16.86]) {
    assert.equal(grade('apro',{...scores,project}).grade,2)
  }
  assert.equal(grade('apro',{...scores,project:16.87}).grade,3)
})

test('unknown POTEC and PAPIN maxima distinguish planned work from lost points', () => {
  const c = course('potec'), route = c.routes[0]
  const s = {'max:L1':15,'max:L2':10}
  assert.equal(projection(c,route,s).earned.parts.practical.count,0)
  assert.equal(projection(c,route,s).perfect.total,100)
  const withScore = projection(c,route,{...s,L1:12})
  assert.equal(withScore.perfect.total,97)
  assert.equal(withScore.low.parts.practical.total,20)
  assert.equal(projection(c,route,{...s,L1:12,'max:L1':20}).perfect.total,92)
  assert.equal(grade('papin',{Z1:12,'max:Z1':15},0,'perfect').total,97)
})

test('current pace uses category history, then the assessed average for missing categories', () => {
  const c = course('potec'), route = c.routes[0]
  const estimate = scores => projection(c,route,scores).pace
  assert.equal(estimate({'max:L1':15,L2:3,B1:5}),null)
  assert.equal(estimate({K1:15}).total,75)
  assert.equal(estimate({K1:15}).grade,4)
  assert.equal(estimate({K1:0}).total,0)
  const pace = estimate({K1:15,'max:L1':10,L1:5,B1:2})
  assert.equal(pace.parts.tests.total,30)
  assert.equal(pace.parts.practical.total,30)
  assert.equal(pace.parts.bonus.total,2)
  assert.equal(pace.total,62)
  assert.equal(pace.samples,2)
  assert.equal(estimate({K1:30,'max:K1':40}).total,75)
})

test('pace respects unknown denominators, route gates and shared caps', () => {
  const c = course('papin')
  assert.equal(projection(c,c.routes[0],{Z1:3}).pace,null)
  assert.equal(projection(c,c.routes[0],{Z1:3,'max:Z1':4}).pace.total,75)
  const mat = course('mat2')
  assert.equal(projection(mat,mat.routes[1],{K:17,L:48}).pace.grade,2)
  assert.equal(projection(mat,mat.routes[1],{E:0}).perfect.unavailable,true)
  const apro = course('apro')
  assert.equal(projection(apro,apro.routes[0],{'activity.points':6}).pace,null)
  assert.equal(projection(apro,apro.routes[0],{'activity.points':6,'activity.played':8}).pace.total,75)
})
