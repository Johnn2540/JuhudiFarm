/** "10HP Diesel Chaff Cutter (2 Blades)" -> "10hp-diesel-chaff-cutter-2-blades" */
export function slugify(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
}

/** Returns a slug that is not in `taken`, appending -2, -3, ... when needed, and records it. */
export function uniqueSlug(input: string, taken: Set<string>): string {
  const base = slugify(input) || "item";
  let slug = base;
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
  taken.add(slug);
  return slug;
}
