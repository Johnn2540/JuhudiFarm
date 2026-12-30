/** Specifications in one CSV cell: "Power: 7.5 HP; Fuel: Petrol", or one "Name: value" per line. */
export function formatSpecs(specs: Record<string, string>): string {
  return Object.entries(specs).map(([k, v]) => `${k}: ${v}`).join("\n");
}

export function parseSpecs(cell: string): Record<string, string> {
  const text = cell.trim();
  const out: Record<string, string> = {};
  for (const part of text.split(/\r?\n/.test(text) ? /\r?\n/ : /;/)) {
    if (!part.trim()) continue;
    const at = part.indexOf(":");
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (at < 1 || !name || !value) throw new Error(`specs must look like "Power: 7.5 HP; Fuel: Petrol" (problem: "${part.trim().slice(0, 60)}")`);
    if (name.length > 60 || value.length > 200) throw new Error(`specification "${name.slice(0, 60)}" is too long`);
    out[name] = value;
  }
  return out;
}
