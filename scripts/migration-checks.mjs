// Verify the runtime contract, not just Drizzle's timestamp-based ledger.
export async function verifyMessageSpacingSchema(query) {
  const rows = await query(`
    SELECT required.table_name, required.column_name
    FROM (VALUES
      ('devices', 'install_id'),
      ('jobs', 'attempt_finished_at'),
      ('campaigns', 'suggested_gap_seconds'),
      ('campaigns', 'send_window_enabled'),
      ('campaigns', 'send_window_start'),
      ('campaigns', 'send_window_end'),
      ('jobs', 'assigned_device_id'),
      ('sim_limits', 'present'),
      ('sim_limits', 'next_send_at'),
      ('sim_limits', 'pause_acknowledged')
    ) AS required(table_name, column_name)
    WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = current_schema()
        AND c.table_name = required.table_name AND c.column_name = required.column_name
    )
  `)
  if (rows.length) {
    const missing = rows.map(row => `${row.table_name}.${row.column_name}`).join(', ')
    throw new Error(`Required message-spacing columns are missing: ${missing}. The migration ledger may have skipped a migration. Apply the forward repair migration before starting the server.`)
  }
}

export async function verifyAbuseSchema(query) {
  const rows = await query(`
    SELECT required.table_name, required.column_name
    FROM (VALUES
      ('abuse_buckets','key'), ('abuse_buckets','used'), ('abuse_buckets','expires_at'),
      ('abuse_leases','key'), ('abuse_leases','token'), ('abuse_leases','expires_at'),
      ('ai_variation_cache','key'), ('ai_variation_cache','result'), ('ai_variation_cache','expires_at')
    ) AS required(table_name,column_name)
    WHERE NOT EXISTS (SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema=current_schema() AND c.table_name=required.table_name AND c.column_name=required.column_name)
  `)
  if (rows.length) throw new Error('Required abuse-control schema is missing; refusing to start the API.')
}
