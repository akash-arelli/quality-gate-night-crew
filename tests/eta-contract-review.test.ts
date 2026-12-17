import { expect, it } from 'vitest'
import { parcelMessage } from '../src/parcel.js'

it('requests a business decision about customer messaging when an ETA is missing', () => {
  const now = new Date('2026-12-20T12:00:00Z')
  expect(parcelMessage({ state: 'in_transit' }, now)).toBe('Delivery estimate unavailable')
})
