import { describe, expect, it } from 'vitest'
import { parcelMessage } from '../src/parcel.js'

describe('parcelMessage', () => {
  const now = new Date('2026-12-20T12:00:00Z')

  it('distinguishes a created label and a completed delivery', () => {
    expect(parcelMessage({ state: 'created' }, now)).toBe('Label created')
    expect(parcelMessage({ state: 'delivered' }, now)).toBe('Delivered')
  })

  it('handles an unknown or invalid ETA', () => {
    expect(parcelMessage({ state: 'in_transit' }, now)).toBe('On the way')
    expect(parcelMessage({ state: 'in_transit', expectedAt: 'unknown' }, now)).toBe('On the way')
  })

  it('marks a parcel as delayed only after its ETA', () => {
    expect(parcelMessage({ state: 'in_transit', expectedAt: '2026-12-20T11:59:59Z' }, now)).toBe('Delivery delayed')
    expect(parcelMessage({ state: 'in_transit', expectedAt: now.toISOString() }, now)).toBe('On the way')
    expect(parcelMessage({ state: 'in_transit', expectedAt: '2026-12-20T12:00:01Z' }, now)).toBe('On the way')
  })
})
