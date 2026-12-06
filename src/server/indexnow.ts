/**
 * IndexNow (https://www.indexnow.org): tells Bing, Yandex and other search engines, and through Bing,
 * ChatGPT search and Copilot, that a page was added or changed, so they fetch it in minutes instead of weeks.
 * The key is derived from the auth secret, so it stays the same across deploys without a new setting; it is
 * served at /<key>.txt to prove the site owns it.
 */
import { createHash } from "node:crypto";
import type { Config } from "./config.ts";

export function indexNowKey(cfg: Pick<Config, "BETTER_AUTH_SECRET" | "BASE_URL">): string {
  return createHash("sha256").update(`indexnow:${cfg.BETTER_AUTH_SECRET ?? cfg.BASE_URL}`).digest("hex").slice(0, 32);
}

/** Only the real public site submits: never local, preview or test servers. */
export function indexNowEnabled(cfg: Pick<Config, "NODE_ENV" | "BASE_URL">): boolean {
  if (cfg.NODE_ENV !== "production") return false;
  const host = new URL(cfg.BASE_URL).hostname;
  return !/(^localhost$|^127\.|\.vercel\.app$|\.local$)/.test(host);
}

export type IndexNowResult = { sent: number; status: number | null; skipped?: string };

/**
 * Submit up to 10,000 page addresses. Never throws: search engines being slow or down must not break a save.
 * `fetcher` is for tests.
 */
export async function submitIndexNow(cfg: Pick<Config, "NODE_ENV" | "BASE_URL" | "BETTER_AUTH_SECRET">, urls: string[], fetcher: typeof fetch = fetch): Promise<IndexNowResult> {
  if (!indexNowEnabled(cfg)) return { sent: 0, status: null, skipped: "Only the live website tells search engines about changes." };
  const host = new URL(cfg.BASE_URL).host;
  const list = [...new Set(urls)].filter((u) => new URL(u).host === host).slice(0, 10_000);
  if (!list.length) return { sent: 0, status: null, skipped: "No pages to send." };
  const key = indexNowKey(cfg);
  try {
    const res = await fetcher("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key, keyLocation: `${cfg.BASE_URL}/${key}.txt`, urlList: list }),
      signal: AbortSignal.timeout(4000),
    });
    return { sent: res.ok ? list.length : 0, status: res.status };
  } catch (e) {
    console.warn("[indexnow]", (e as Error).message);
    return { sent: 0, status: null, skipped: "The search engines could not be reached. Try again later." };
  }
}
