import { eq } from "drizzle-orm";
import * as schema from "../../db/schema.ts";
import type { AnyDb } from "../../db/types.ts";
import { defaultSettings, settingSchemas, type SettingKey, type SettingValue } from "../../lib/settings.ts";

export type Settings = { [K in SettingKey]: SettingValue<K> };

/** All settings, falling back to defaults for missing/invalid keys. */
export async function getSettings(db: AnyDb): Promise<Settings> {
  const rows = await db.select().from(schema.siteSettings);
  const out = { ...defaultSettings } as Settings;
  for (const r of rows) {
    const key = r.key as SettingKey;
    if (!(key in settingSchemas)) continue;
    const parsed = settingSchemas[key].safeParse(r.value);
    if (parsed.success) (out as Record<string, unknown>)[key] = parsed.data;
  }
  return out;
}

export async function putSetting<K extends SettingKey>(db: AnyDb, key: K, value: unknown, actorId: string | null) {
  const parsed = settingSchemas[key].parse(value);
  await db
    .insert(schema.siteSettings)
    .values({ key, value: parsed, updatedBy: actorId })
    .onConflictDoUpdate({ target: schema.siteSettings.key, set: { value: parsed, updatedBy: actorId, updatedAt: new Date() } });
  const [row] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, key));
  return row!.value as SettingValue<K>;
}
