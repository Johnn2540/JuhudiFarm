/** Buying guides, stored as one site_settings row ("guides"); the built-in DEFAULT_GUIDES until staff save their own. */
import { eq } from "drizzle-orm";
import * as schema from "../../db/schema.ts";
import type { AnyDb } from "../../db/types.ts";
import { DEFAULT_GUIDES, GUIDES_KEY, GuidesSchema, type Guide } from "../../lib/guides.ts";

const TTL_MS = 30_000;
let cache: { at: number; list: Guide[] } | null = null;

export async function getGuides(db: AnyDb): Promise<Guide[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.list;
  const [row] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, GUIDES_KEY));
  const parsed = row ? GuidesSchema.safeParse(row.value) : null;
  const list = parsed?.success ? parsed.data : DEFAULT_GUIDES;
  cache = { at: Date.now(), list };
  return list;
}

export const publishedGuides = async (db: AnyDb) => (await getGuides(db)).filter((g) => g.published);

export async function saveGuides(db: AnyDb, list: Guide[], actorId: string | null): Promise<Guide[]> {
  const value = GuidesSchema.parse(list);
  await db
    .insert(schema.siteSettings)
    .values({ key: GUIDES_KEY, value, updatedBy: actorId })
    .onConflictDoUpdate({ target: schema.siteSettings.key, set: { value, updatedBy: actorId, updatedAt: new Date() } });
  cache = null;
  return value;
}

/** Today's date in Kenya, YYYY-MM-DD. */
export const todayKe = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10);
