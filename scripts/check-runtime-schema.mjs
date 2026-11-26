// Verify the same relational queries used by list pages without reading records.
try {
  const { db } = await import('../dist/db/index.js')
  await db.query.campaigns.findMany({
    limit: 0,
    with: { createdBy: { columns: { id: true, name: true, email: true } } },
  })
  await db.query.contacts.findMany({ limit: 0 })
  console.log('Campaign and contact runtime queries passed. No records were returned.')
} catch (error) {
  console.error('Runtime schema verification failed:', error?.code || error?.name,
    error?.message?.replace(/postgres(?:ql)?:\/\/\S+/g, '[redacted]'))
  process.exitCode = 1
}
