import test from 'node:test'
import assert from 'node:assert/strict'
import {displayScore, parseScore} from '../web/score-input.mjs'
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
