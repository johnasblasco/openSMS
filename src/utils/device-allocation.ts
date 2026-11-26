import { z } from 'zod'

export const allocationSchema = z.array(z.object({
  deviceId: z.string().uuid(),
  simSlot: z.union([z.literal(1), z.literal(2)]),
  count: z.number().int().min(0).max(100000),
}).strict()).min(1).max(200)

export function expandAllocation(value: unknown, recipientCount: number) {
  const rows = allocationSchema.parse(value)
  const keys = rows.map(row => `${row.deviceId}:${row.simSlot}`)
  if (new Set(keys).size !== keys.length) throw new Error('Select each device SIM only once.')
  if (rows.reduce((total, row) => total + row.count, 0) !== recipientCount) {
    throw new Error('Device allocation must match the number of recipients.')
  }
  // Round robin keeps each scheduled batch spread across the selected devices.
  const remaining = rows.map(row => row.count)
  const assignments: { assignedDeviceId: string; simSlot: number }[] = []
  while (assignments.length < recipientCount) {
    rows.forEach((row, index) => {
      if (remaining[index]-- > 0) assignments.push({ assignedDeviceId: row.deviceId, simSlot: row.simSlot })
    })
  }
  return assignments
}
