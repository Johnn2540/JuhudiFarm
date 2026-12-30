import * as schema from "../../db/schema.ts";
import type { AnyDb } from "../../db/types.ts";

/** Records an admin action. Never throws (auditing must not break the action itself). */
export async function audit(db: AnyDb, actorId: string | null, action: string, entity: string, entityId: string | number | null, diff?: unknown) {
  try {
    await db.insert(schema.auditLog).values({ actorId, action, entity, entityId: entityId === null ? null : String(entityId), diff: diff ?? null });
  } catch (e) {
    console.error("[audit] failed", e);
  }
}
