export type Shipment = {
  state: 'created' | 'in_transit' | 'delivered'
  expectedAt?: string
}

const HOUR_MS = 60 * 60 * 1_000
const DAY_MS = 24 * HOUR_MS

function overdueMessage(overdueMs: number): string {
  if (overdueMs >= 2 * DAY_MS) {
    return 'Contact delivery support'
  }
  if (overdueMs >= 12 * HOUR_MS) {
    return 'Delivery delayed overnight'
  }
  return 'Delivery delayed'
}

function deliveryWindowMessage(expectedMs: number, nowMs: number): string {
  const remainingMs = expectedMs - nowMs
  if (remainingMs < 0) {
    return overdueMessage(-remainingMs)
  }
  if (remainingMs < HOUR_MS) {
    return 'On the way'
  }
  if (remainingMs < DAY_MS) {
    return 'Expected today'
  }
  if (remainingMs < 2 * DAY_MS) {
    return 'Expected tomorrow'
  }
  if (remainingMs < 7 * DAY_MS) {
    return 'Expected this week'
  }
  return 'Delivery scheduled'
}

export function parcelMessage(shipment: Shipment, now: Date): string {
  if (shipment.state === 'delivered') return 'Delivered'
  if (shipment.state === 'created') return 'Label created'
  if (shipment.expectedAt === undefined) return 'On the way'

  const expected = Date.parse(shipment.expectedAt)
  if (Number.isNaN(expected)) return 'On the way'
  return deliveryWindowMessage(expected, now.getTime())
}