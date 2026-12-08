import { escapeHtml, sanitizeHttpsUrl } from "./utils";

interface RichTextNode {
  e: string;
  t?: string;
  f?: [number, number, number][];
  c?: unknown;
  u?: string;
  l?: boolean | number;
  o?: boolean;
  h?: { a?: string; c?: RichTextNode[] }[];
  id?: string;
}

interface MediaSource {
  url?: string;
  dimensions?: { width?: number; height?: number };
}

export interface RichTextMediaAsset {
  id: string;
  mimetype?: string;
  url?: string;
  width?: number;
  height?: number;
  [size: string]: MediaSource | string | number | null | undefined;
}

export interface RedditContentPayload {
  richtext?: string | null;
  richtextMedia?: RichTextMediaAsset[] | null;
  markdown?: string | null;
}

const FORMATS: readonly [number, string][] = [
  [1, "strong"],
  [2, "em"],
  [8, "del"],
  [32, "sup"],
  [64, "code"],
];

const MEDIA_SIZES = ["xxxlarge", "xxlarge", "xlarge", "large", "medium", "small"];

interface RenderContext {
  media: Map<string, RichTextMediaAsset>;
  origin: string;
  thingId?: string;
}

function wrapFormats(html: string, bits: number): string {
  let result = html;
  for (let i = FORMATS.length - 1; i >= 0; i--) {
    const [bit, tag] = FORMATS[i];
    if (bits & bit) result = `<${tag}>${result}</${tag}>`;
  }
  return result;
}

function renderFormatted(node: RichTextNode, render: (text: string) => string): string {
  const chars = Array.from(node.t ?? "");
  const slice = (from: number, to?: number) => chars.slice(from, to).join("");
  const ranges = [...(node.f ?? [])].sort((a, b) => a[1] - b[1]);
  let html = "";
  let position = 0;
  for (const [bits, start, length] of ranges) {
    if (start > position) html += render(slice(position, start));
    html += wrapFormats(render(slice(start, start + length)), bits);
    position = Math.max(position, start + length);
  }
  if (position < chars.length) html += render(slice(position));
  return html;
}

function pickMediaUrl(asset: RichTextMediaAsset | undefined, origin: string): string | undefined {
  if (!asset) return undefined;
  for (const size of MEDIA_SIZES) {
    const source = asset[size] as MediaSource | null | undefined;
    const url = sanitizeHttpsUrl(source?.url, origin);
    if (url) return url;
  }
  return sanitizeHttpsUrl(asset.url, origin);
}

function renderMediaNode(node: RichTextNode, ctx: RenderContext): string {
  const id = node.id;
  if (!id) return "";
  if (node.e === "video") {
    const thing = escapeHtml(ctx.thingId ?? id);
    const url = `${ctx.origin}/link/${thing}/video/${escapeHtml(id)}/player`;
    return `<a href="${url}">[Video]</a>`;
  }
  if (id.startsWith("giphy|")) {
    const giphyId = id.split("|")[1];
    if (giphyId) {
      const url = `https://giphy.com/gifs/${escapeHtml(giphyId)}`;
      return `<a href="${url}">[GIF]</a>`;
    }
    return "";
  }
  const url = pickMediaUrl(ctx.media.get(id), ctx.origin);
  if (!url) return "";
  return `<img src="${escapeHtml(url)}" alt="">`;
}

function renderInline(nodes: RichTextNode[] | undefined, ctx: RenderContext): string {
  if (!Array.isArray(nodes)) return "";
  return nodes
    .map((node) => {
      if (!node || typeof node !== "object") return "";
      switch (node.e) {
        case "text":
          return renderFormatted(node, escapeHtml);
        case "link": {
          const href = sanitizeHttpsUrl(node.u, ctx.origin);
          if (!href) return renderFormatted(node, escapeHtml);
          return renderFormatted(
            node,
            (text) => `<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>`,
          );
        }
        case "r/":
        case "u/": {
          const label = `${node.e}${node.t ?? ""}`;
          const href = `${ctx.origin}/${escapeHtml(label)}`;
          return `<a href="${href}">${escapeHtml(label)}</a>`;
        }
        case "spoilertext":
          return `<span>[Spoiler: ${renderInline(node.c as RichTextNode[] | undefined, ctx)}]</span>`;
        case "br":
          return "<br>";
        case "gif":
        case "img":
        case "video":
          return renderMediaNode(node, ctx);
        default:
          return escapeHtml(node.t ?? "");
      }
    })
    .join("");
}

function renderTable(node: RichTextNode, ctx: RenderContext): string {
  const headers = Array.isArray(node.h) ? node.h : [];
  const head = headers
    .map((cell) => `<th>${renderInline(cell?.c, ctx)}</th>`)
    .join("");
  const rows = (Array.isArray(node.c) ? (node.c as { c?: RichTextNode[] }[][]) : [])
    .map(
      (row) =>
        `<tr>${(Array.isArray(row) ? row : [])
          .map((cell) => `<td>${renderInline(cell?.c, ctx)}</td>`)
          .join("")}</tr>`,
    )
    .join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}

function renderBlocks(nodes: RichTextNode[] | undefined, ctx: RenderContext): string {
  if (!Array.isArray(nodes)) return "";
  return nodes
    .map((node) => {
      if (!node || typeof node !== "object") return "";
      switch (node.e) {
        case "par":
          return `<p>${renderInline(node.c as RichTextNode[] | undefined, ctx)}</p>`;
        case "h": {
          const level = Math.min(Math.max(Number(node.l) || 1, 1), 6);
          return `<h${level}>${renderInline(node.c as RichTextNode[] | undefined, ctx)}</h${level}>`;
        }
        case "blockquote":
          return `<blockquote>${renderBlocks(node.c as RichTextNode[] | undefined, ctx)}</blockquote>`;
        case "list": {
          const tag = node.o ? "ol" : "ul";
          return `<${tag}>${renderBlocks(node.c as RichTextNode[] | undefined, ctx)}</${tag}>`;
        }
        case "li": {
          const children = Array.isArray(node.c) ? (node.c as RichTextNode[]) : [];
          return children.length === 1 && children[0]?.e === "par"
            ? `<li>${renderInline(children[0].c as RichTextNode[] | undefined, ctx)}</li>`
            : `<li>${renderBlocks(children, ctx)}</li>`;
        }
        case "code": {
          const lines = (Array.isArray(node.c) ? (node.c as RichTextNode[]) : []).map(
            (line) => line?.t ?? "",
          );
          return `<pre><code>${escapeHtml(lines.join("\n"))}</code></pre>`;
        }
        case "hr":
          return "<hr>";
        case "table":
          return renderTable(node, ctx);
        case "img":
        case "gif":
        case "video":
          return `<p>${renderMediaNode(node, ctx)}</p>`;
        default:
          return Array.isArray(node.c)
            ? `<p>${renderInline(node.c as RichTextNode[], ctx)}</p>`
            : node.t
              ? `<p>${escapeHtml(node.t)}</p>`
              : "";
      }
    })
    .join("");
}

function markdownToPlainHtml(markdown: string): string {
  return markdown
    .split(/\n{2,}/)
    .filter((paragraph) => paragraph.trim())
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, "<br>")}</p>`)
    .join("");
}

export function contentToHtml(
  content: RedditContentPayload | null | undefined,
  origin: string,
  thingId?: string,
): string {
  if (!content) return "";
  const media = new Map<string, RichTextMediaAsset>();
  for (const asset of content.richtextMedia ?? []) {
    if (asset?.id) media.set(asset.id, asset);
  }

  let body = "";
  if (typeof content.richtext === "string" && content.richtext.trim()) {
    try {
      const parsed = JSON.parse(content.richtext);
      const doc = parsed?.document;
      if (Array.isArray(doc)) {
        body = renderBlocks(doc as RichTextNode[], { media, origin, thingId });
      }
    } catch {
      body = "";
    }
  }

  if (!body && typeof content.markdown === "string" && content.markdown.trim()) {
    body = markdownToPlainHtml(content.markdown);
  }

  return body.replace(/<\/(strong|em|del|sup|code)><\1>/g, "");
}
