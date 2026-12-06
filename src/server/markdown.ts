/**
 * Simple text formatting for buying guides, written by staff in the admin. Everything is HTML-escaped first,
 * so no HTML or scripts can get in; only these are turned into markup:
 *
 *   ## Heading · ### Smaller heading · - list item · 1. numbered item · > tip
 *   **bold** · *italic* · [link text](/c/chaff-cutters) or [text](https://…)
 *
 * Blank lines separate paragraphs.
 */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function inline(raw: string): string {
  let s = esc(raw);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (all, text: string, href: string) => {
    const url = href.replace(/&amp;/g, "&");
    if (/^\/(?!\/)/.test(url)) return `<a href="${esc(url)}">${text}</a>`;
    if (/^https:\/\/[^\s]+$/i.test(url)) return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
    return all; // anything else (javascript:, data:, //host) stays as plain text
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1<em>$2</em>");
  return s;
}

const slugId = (t: string) => t.toLowerCase().replace(/<[^>]*>/g, "").replace(/&[a-z#0-9]+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);

export type Rendered = { html: string; headings: { id: string; text: string }[] };

export function renderMarkdown(src: string): Rendered {
  const out: string[] = [];
  const headings: Rendered["headings"] = [];
  const blocks = src.replace(/\r\n?/g, "\n").split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim());
    if (!lines.length) continue;
    let i = 0;
    let para: string[] = [];
    const flush = () => {
      if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
      para = [];
    };
    while (i < lines.length) {
      const line = lines[i]!.trim();
      let m: RegExpExecArray | null;
      if ((m = /^(#{2,3})\s+(.+)$/.exec(line))) {
        flush();
        const tag = m[1]!.length === 2 ? "h2" : "h3";
        const text = inline(m[2]!);
        const id = slugId(m[2]!);
        if (tag === "h2") headings.push({ id, text: m[2]!.replace(/\*\*/g, "") });
        out.push(`<${tag} id="${id}">${text}</${tag}>`);
        i++;
      } else if (/^[-*]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
        flush();
        const ordered = /^\d/.test(line);
        const re = ordered ? /^\d+[.)]\s+/ : /^[-*]\s+/;
        const items: string[] = [];
        while (i < lines.length && re.test(lines[i]!.trim())) {
          let item = lines[i]!.trim().replace(re, "");
          i++;
          // indented continuation lines belong to the item
          while (i < lines.length && /^\s+\S/.test(lines[i]!) && !re.test(lines[i]!.trim())) item += " " + lines[i++]!.trim();
          items.push(`<li>${inline(item)}</li>`);
        }
        out.push(ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`);
      } else if (/^>\s?/.test(line)) {
        flush();
        const parts: string[] = [];
        while (i < lines.length && /^>\s?/.test(lines[i]!.trim())) parts.push(lines[i++]!.trim().replace(/^>\s?/, ""));
        out.push(`<blockquote><p>${inline(parts.join(" "))}</p></blockquote>`);
      } else {
        para.push(line);
        i++;
      }
    }
    flush();
  }
  return { html: out.join("\n"), headings };
}

/** Plain text (for AI summaries): formatting marks removed, links kept as "text (url)". */
export function plainText(src: string, baseUrl: string): string {
  return src
    .replace(/\r\n?/g, "\n")
    .replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (_, t, u) => `${t} (${baseUrl}${u})`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, "$1 ($2)")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/(^|[^*\w])\*([^*\s][^*]*)\*(?!\w)/g, "$1$2");
}
