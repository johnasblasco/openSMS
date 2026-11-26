import { and, eq } from 'drizzle-orm'
import { db } from '../db/index.js'
import { workspaces, workspaceUsers } from '../db/schema.js'

export async function canAccessWorkspace(workspaceId: string, userId: string) {
  const workspace = await db.query.workspaces.findFirst({ where: eq(workspaces.id, workspaceId) })
  if (!workspace) return false
  if (workspace.ownerId === userId) return true
  const membership = await db.query.workspaceUsers.findFirst({
    where: and(eq(workspaceUsers.workspaceId, workspaceId), eq(workspaceUsers.userId, userId)),
  })
  return Boolean(membership)
}
