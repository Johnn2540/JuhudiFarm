/**
 * Product image storage.
 *  - "cloudinary" (production): images are uploaded to Cloudinary; resized versions are served by
 *    Cloudinary's CDN via URL transformations (800px for product view, 320px for cards, auto format).
 *  - "local" (development): two WebP sizes are written to UPLOAD_DIR and served at /uploads.
 * Every upload is validated as a real image and auto-rotated before it is stored.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import type { Config } from "./config.ts";

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

export type StoredImage = { url: string; thumbUrl: string; storageKey: string; width: number; height: number };

export interface Storage {
  readonly kind: "local" | "cloudinary";
  /** Stores an already-validated image (see prepareImage) and returns its URLs. */
  put(img: PreparedImage, name: string): Promise<StoredImage>;
  remove(storageKey: string): Promise<void>;
}

export class UploadError extends Error {}

type Fetch = typeof fetch;

/* ---------------------------------------------------------------- shared */

export type PreparedImage = { data: Buffer; width: number; height: number };

/** Validates the file is an image, fixes camera rotation and caps it at 2000px (WebP, high quality). */
export async function prepareImage(input: Buffer): Promise<PreparedImage> {
  if (input.byteLength > MAX_UPLOAD_BYTES) throw new UploadError("Image is larger than 8 MB");
  let format: string | undefined;
  try {
    const meta = await sharp(input).metadata();
    format = meta.width && meta.height ? meta.format : undefined;
  } catch {
    format = undefined;
  }
  if (!format || !["jpeg", "png", "webp", "avif", "gif", "tiff", "heif"].includes(format))
    throw new UploadError("File is not a supported image (use JPG, PNG or WebP)");
  try {
    const out = await sharp(input).rotate().resize({ width: 2000, height: 2000, fit: "inside", withoutEnlargement: true }).webp({ quality: 90 }).toBuffer({ resolveWithObject: true });
    return { data: out.data, width: out.info.width, height: out.info.height };
  } catch {
    throw new UploadError("The image file is damaged or could not be read. Try saving it again as JPG or PNG.");
  }
}

/** Validates, stores and returns the image (the one call the admin API uses). */
export async function storeProductImage(storage: Storage, input: Buffer, productSlug: string): Promise<StoredImage> {
  return storage.put(await prepareImage(input), productSlug);
}

export async function removeProductImage(storage: Storage, storageKey: string) {
  await storage.remove(storageKey);
}

/* ------------------------------------------------------------ cloudinary */

/** Cloudinary signature: SHA-1 of the alphabetically sorted params + API secret. */
export function cloudinarySignature(params: Record<string, string | number>, apiSecret: string) {
  const toSign = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return createHash("sha1").update(toSign + apiSecret).digest("hex");
}

/** Delivery URL with a transformation, e.g. cloudinaryUrl("demo", "folder/x", 3, "w_320") */
export function cloudinaryUrl(cloud: string, publicId: string, version: number | string, transform: string) {
  return `https://res.cloudinary.com/${cloud}/image/upload/${transform}/v${version}/${publicId}`;
}

export const CARD_TRANSFORM = "c_limit,w_320,h_320,f_auto,q_auto";
export const VIEW_TRANSFORM = "c_limit,w_800,h_800,f_auto,q_auto";

function cloudinaryStorage(cfg: Config, fetchImpl: Fetch): Storage {
  const cloud = cfg.CLOUDINARY_CLOUD_NAME!;
  const key = cfg.CLOUDINARY_API_KEY!;
  const secret = cfg.CLOUDINARY_API_SECRET!;
  const api = `https://api.cloudinary.com/v1_1/${cloud}/image`;
  return {
    kind: "cloudinary",
    async put(img, name) {
      const timestamp = Math.floor(Date.now() / 1000);
      const params = { folder: cfg.CLOUDINARY_FOLDER, public_id: `${name}-${randomUUID().slice(0, 8)}`, timestamp };
      const form = new FormData();
      for (const [k, v] of Object.entries(params)) form.set(k, String(v));
      form.set("api_key", key);
      form.set("signature", cloudinarySignature(params, secret));
      form.set("file", new Blob([new Uint8Array(img.data)], { type: "image/webp" }), `${name}.webp`);
      const res = await fetchImpl(`${api}/upload`, { method: "POST", body: form });
      const j = (await res.json().catch(() => ({}))) as { public_id?: string; version?: number; width?: number; height?: number; error?: { message?: string } };
      if (!res.ok || !j.public_id) throw new UploadError(`Cloudinary upload failed: ${j.error?.message ?? `HTTP ${res.status}`}`);
      return {
        url: cloudinaryUrl(cloud, j.public_id, j.version ?? 1, VIEW_TRANSFORM),
        thumbUrl: cloudinaryUrl(cloud, j.public_id, j.version ?? 1, CARD_TRANSFORM),
        storageKey: `cloudinary:${j.public_id}`,
        width: j.width ?? img.width,
        height: j.height ?? img.height,
      };
    },
    async remove(storageKey) {
      if (!storageKey.startsWith("cloudinary:")) return;
      const publicId = storageKey.slice("cloudinary:".length);
      const timestamp = Math.floor(Date.now() / 1000);
      const params = { public_id: publicId, timestamp };
      const form = new FormData();
      for (const [k, v] of Object.entries(params)) form.set(k, String(v));
      form.set("api_key", key);
      form.set("signature", cloudinarySignature(params, secret));
      const res = await fetchImpl(`${api}/destroy`, { method: "POST", body: form });
      if (!res.ok) throw new Error(`Cloudinary delete failed: HTTP ${res.status}`);
    },
  };
}

/* ----------------------------------------------------------------- local */

function localStorage(cfg: Config): Storage {
  return {
    kind: "local",
    async put(img, name) {
      const id = `${name}-${randomUUID().slice(0, 8)}`;
      const full = await sharp(img.data).resize({ width: 800, height: 800, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
      const thumb = await sharp(img.data).resize({ width: 320, height: 320, fit: "inside", withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
      const dir = path.join(cfg.uploadDir, "products");
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, `${id}.webp`), full.data);
      await fs.writeFile(path.join(dir, `${id}-320.webp`), thumb);
      return { url: `/uploads/products/${id}.webp`, thumbUrl: `/uploads/products/${id}-320.webp`, storageKey: `local:products/${id}`, width: full.info.width, height: full.info.height };
    },
    async remove(storageKey) {
      if (!storageKey.startsWith("local:")) return;
      const base = path.join(cfg.uploadDir, storageKey.slice("local:".length));
      await fs.rm(`${base}.webp`, { force: true });
      await fs.rm(`${base}-320.webp`, { force: true });
    },
  };
}

export function createStorage(cfg: Config, fetchImpl: Fetch = fetch): Storage {
  return cfg.STORAGE === "cloudinary" ? cloudinaryStorage(cfg, fetchImpl) : localStorage(cfg);
}
