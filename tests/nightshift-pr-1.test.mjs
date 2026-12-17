import assert from 'node:assert/strict'
import { test } from 'vitest'
import { parcelMessage } from '../src/parcel.js'

const cases = [
  {
    "state": "in_transit",
    "expectedAt": null,
    "message": "On the way"
  },
  {
    "state": "in_transit",
    "expectedAt": "invalid",
    "message": "On the way"
  },
  {
    "state": "in_transit",
    "expectedAt": "2026-10-12T01:20:00.000Z",
    "message": "Contact delivery support"
  },
  {
    "state": "in_transit",
    "expectedAt": "2026-12-18T12:01:00.000Z",
    "message": "Delivery delayed overnight"
  },
  {
    "state": "in_transit",
    "expectedAt": "2026-12-20T00:01:00.000Z",
    "message": "Delivery delayed"
  },
  {
    "state": "in_transit",
    "expectedAt": "2026-12-20T12:00:00.000Z",
    "message": "On the way"
  },
  {
    "state": "in_transit",
    "expectedAt": "2026-12-20T13:00:00.000Z",
    "message": "Expected today"
  },
  {
    "state": "in_transit",
    "expectedAt": "2026-12-21T12:00:00.000Z",
    "message": "Expected tomorrow"
  },
  {
    "state": "in_transit",
    "expectedAt": "2026-12-22T12:00:00.000Z",
    "message": "Expected this week"
  },
  {
    "state": "in_transit",
    "expectedAt": "2026-12-27T12:00:00.000Z",
    "message": "Delivery scheduled"
  }
]
for (const [index, { state, expectedAt, message }] of cases.entries()) {
  test('parcel case ' + index, () => {
    const shipment = expectedAt === null ? { state } : { state, expectedAt }
    assert.equal(parcelMessage(shipment, new Date('2026-12-20T12:00:00Z')), message)
  })
}
