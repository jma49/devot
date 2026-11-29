import { expect, it } from 'vitest'
import { sameItems } from './arrays'

it('sees an equal list in a new array as the same, and order or length as a difference', () => {
  expect(sameItems(['a', 'b'], ['a', 'b'])).toBe(true)
  expect(sameItems(['a', 'b'], ['b', 'a'])).toBe(false)
  expect(sameItems(['a'], ['a', 'b'])).toBe(false)
  const one = [{}]
  expect(sameItems(one, one)).toBe(true)
  expect(sameItems([{}], [{}])).toBe(false)
})
