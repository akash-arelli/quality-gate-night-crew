// Fixed input for the credential-free crash regression, independent of demo PRs.
export type Shipment = {
  state: 'created' | 'in_transit' | 'delivered'
  expectedAt?: string
}

export function parcelMessage(shipment: Shipment, now: Date): string {
  if (shipment.state === 'delivered') return 'Delivered'
  if (shipment.state === 'created') return 'Label created'
  if (shipment.expectedAt === undefined) return 'On the way'

  const expected = Date.parse(shipment.expectedAt)
  if (Number.isNaN(expected)) return 'On the way'
  if (expected < now.getTime()) return 'Delivery delayed'
  return 'On the way'
}
