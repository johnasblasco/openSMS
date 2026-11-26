// Adapt older personalization/pacing fixtures to the explicit device routing contract.
// All database methods used here are mocked; this helper never sends an SMS.
export async function routeSend(send: any, db: any, mock: any, req: any, res: any) {
  const deviceId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  mock.method(db.query.devices, 'findMany', async () => [{ id: deviceId, workspaceId: 'workspace' }])
  mock.method(db.query.simLimits, 'findMany', async () => [1, 2].map(simSlot => ({ deviceId, simSlot, present: true, paused: false })))
  mock.method(db, 'transaction', async (run: any) => run(db))
  const total = new Set(req.body.contactIds).size
  const distribution = req.body.simDistribution
  const deviceAllocation = distribution
    ? [{ deviceId, simSlot: 1, count: distribution.sim1Count }, { deviceId, simSlot: 2, count: distribution.sim2Count }]
    : [{ deviceId, simSlot: req.body.simSlot || 1, count: total }]
  return send({ ...req, body: { ...req.body, deviceAllocation } }, res)
}
