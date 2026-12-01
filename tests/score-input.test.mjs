import test from 'node:test'
import assert from 'node:assert/strict'
import {displayScore, parseScore, parseScoreEntry} from '../web/score-input.mjs'
import {fieldsFor} from '../web/engine.mjs'

const [testField] = fieldsFor({items:[{id:'K1', label:'Kolokwium', max:20}]})

test('Polish point and percentage inputs map to the same stored score', () => {
  assert.equal(parseScore('14,17', testField), 14.17)
  assert.equal(parseScore(' 70,85 % ', testField), 14.17)
  assert.equal(parseScore('70.85', testField, 'percent'), 14.17)
  assert.equal(parseScore('14,17 pkt', testField, 'percent'), 14.17)
  assert.equal(displayScore(14.17, testField, 'percent'), '70,85')
  assert.equal(parseScore('0%', testField), 0)
  assert.equal(parseScore('', testField), undefined)
  for (const invalid of ['101%', '-1', '3,2,1', 'NaN', '21 pkt']) {
    assert.throws(() => parseScore(invalid, testField))
  }
})

test('a shared cap or an attendance count is not a percentage denominator', () => {
  const [lab] = fieldsFor({cap:60, items:[{id:'L1', label:'Lab'}]})
  assert.equal(parseScore('4', lab, 'percent'), 4)
  assert.throws(() => parseScore('50%', lab))
  assert.throws(() => parseScore('1,5', {integer:true}))
})

test('raw homework percentages and APRO factors keep their own scales', () => {
  const [homework] = fieldsFor({unit:'percent', items:[{id:'H', label:'Zeszyt', max:100}]})
  const [factor] = fieldsFor({items:[{id:'L', label:'Lab', max:1, factors:['Test']}]})
  assert.equal(parseScore('91%', homework), 91)
  assert.equal(parseScore('66,67%', factor), 0.6667)
  assert.equal(displayScore(0.6667, factor, 'percent'), '66,67')
})

test('point rows accept an editable maximum, a pasted pair and percent against that maximum', () => {
  const field = {maximumKey:'max:K',defaultMaximum:20}
  assert.deepEqual(parseScoreEntry('12 / 15',field,''),{points:12,override:15})
  assert.deepEqual(parseScoreEntry('12,5 / 25',field,''),{points:12.5,override:25})
  assert.deepEqual(parseScoreEntry('80%',field,'15'),{points:12,override:15})
  assert.deepEqual(parseScoreEntry('',field,'15'),{points:undefined,override:15})
  assert.deepEqual(parseScoreEntry('12',field,''),{points:12,override:undefined})
  assert.deepEqual(parseScoreEntry('0/20',field,'15'),{points:0,override:undefined})
  for (const raw of ['12/0','20/15','1/2/3','12/','/15']) assert.throws(()=>parseScoreEntry(raw,field,''))
})
