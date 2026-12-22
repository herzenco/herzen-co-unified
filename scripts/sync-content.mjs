import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

const PROPERTY = "herzenco";
const SITE_URL = (() => {
  const url = new URL(process.env.SITE_URL || "https://www.herzenco.co");
  if (url.hostname === "herzenco.co") url.hostname = "www.herzenco.co";
  return url.href.replace(/\/$/, "");
})();
const MANIFEST = ".occ-content-manifest.json";
const RESOURCE_START = "<!-- OCC_RESOURCES_START -->";
const RESOURCE_END = "<!-- OCC_RESOURCES_END -->";
const SITEMAP_START = "<!-- OCC_RESOURCES_SITEMAP_START -->";
const SITEMAP_END = "<!-- OCC_RESOURCES_SITEMAP_END -->";
const SHA256 = /^[0-9a-f]{64}$/;

const sanitizer = {
  allowedTags: ["p", "br", "strong", "em", "s", "blockquote", "ul", "ol", "li", "h2", "h3", "h4", "h5", "h6", "a", "code", "pre", "hr", "img", "figure", "figcaption", "table", "thead", "tbody", "tr", "th", "td"],
  allowedAttributes: { a: ["href", "title"], img: ["src", "alt", "title", "width", "height", "loading"], th: ["scope"], td: ["colspan", "rowspan"] },
  allowedSchemes: ["http", "https", "mailto"],
  allowProtocolRelative: false,
  transformTags: {
    a: (_tag, attrs) => ({ tagName: "a", attribs: { ...attrs, ...(attrs.href?.startsWith("http") ? { rel: "noopener noreferrer" } : {}) } }),
    img: (_tag, attrs) => ({ tagName: "img", attribs: { ...attrs, loading: "lazy" } }),
  },
};

export function escapeHtml(value = "") {
  return String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

export function sanitizeMarkdown(value = "") {
  return sanitizeHtml(marked.parse(String(value), { async: false, gfm: true }), sanitizer);
}

function isoDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid publication date: ${value || "(missing)"}`);
  return date.toISOString();
}

function displayDate(value) {
  return new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(value));
}

function mediaUrl(value = "") {
  const url = String(value).trim();
  return /^(https?:\/\/|\/(?!\/))/i.test(url) ? url : "";
}

export function normalizePublishedItems(payload) {
  const items = Array.isArray(payload) ? payload : payload?.data;
  if (!Array.isArray(items)) throw new Error("OCC content response must contain a data array");
  return items.map((item) => {
    const slug = String(item?.slug || "");
    if (item?.property !== PROPERTY) throw new Error("OCC returned content outside the Herzen Co. public property");
    if (item?.status !== "published") throw new Error("OCC returned content outside the requested published set");
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error(`Invalid content slug: ${slug || "(missing)"}`);
    const title = String(item.title || "").trim();
    const excerpt = String(item.excerpt || item.meta_description || item.brief || "").trim();
    const body = String(item.body || "").trim();
    const revision = Number(item.revision);
    const revisionDigest = String(item.revision_digest || "").trim();
    if (!item.id || !title || !excerpt || !body || !Number.isInteger(revision) || revision < 1 || !SHA256.test(revisionDigest)) {
      throw new Error(`Published item "${slug}" is missing a required field`);
    }
    const publishedAt = isoDate(item.published_at || item.publish_at);
    const updatedAt = isoDate(item.updated_at || item.published_at || item.publish_at);
    const heroImage = item.hero_image && typeof item.hero_image === "object" && !Array.isArray(item.hero_image) ? item.hero_image : {};
    return {
      id: String(item.id), revision, revisionDigest, slug, title, excerpt, body, publishedAt, updatedAt,
      seoTitle: String(item.seo_title || item.seo?.title || title).trim(),
      seoDescription: String(item.meta_description || item.seo?.description || excerpt).trim(),
      heroImageUrl: mediaUrl(heroImage.url),
      heroImageAlt: String(heroImage.alt || "").trim(),
      canonicalUrl: String(item.final_url || item.canonical_url || `${SITE_URL}/resources/${slug}/`).trim(),
      author: String(item.author || "Herzen Co.").trim(),
      category: String(item.category || "Resources").trim(),
    };
  }).sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
}

function replaceSection(source, start, end, replacement) {
  const pattern = new RegExp(`${start}[\\s\\S]*?${end}`);
  if (!pattern.test(source)) throw new Error(`Missing generated-content markers: ${start}`);
  return source.replace(pattern, `${start}\n${replacement}\n      ${end}`);
}

function resourceCards(items) {
  if (!items.length) return '      <div class="resources-empty"><p>No resources published yet.</p></div>';
  const cards = items.map((item, index) => `        <article class="article-card">
          <span class="article-number" aria-hidden="true">${String(index + 1).padStart(2, "0")}</span>
          <div class="article-meta"><span>${escapeHtml(item.category)}</span><time datetime="${item.publishedAt}">${displayDate(item.publishedAt)}</time></div>
          <h2><a href="/resources/${item.slug}/">${escapeHtml(item.title)}</a></h2>
          <p>${escapeHtml(item.excerpt)}</p>
          <a class="story-link" href="/resources/${item.slug}/">Read article <span aria-hidden="true">→</span></a>
        </article>`).join("\n");
  return `      <div class="article-grid">\n${cards}\n      </div>`;
}

function siteChrome(template) {
  const header = template.match(/(<header class="site-header">[\s\S]*?<\/header>)/i)?.[1];
  const footer = template.match(/(<footer class="site-footer">[\s\S]*?<\/footer>)/i)?.[1];
  const trackingHead = template.match(/<head>([\s\S]*?)<meta charset=/i)?.[1] || "";
  const fontLinks = (template.match(/<link rel="preconnect"[\s\S]*?<noscript><link rel="stylesheet"[\s\S]*?<\/noscript>/i) || [""])[0];
  const bodyTracking = template.match(/<body>([\s\S]*?)<a class="skip-link"/i)?.[1] || "";
  if (!header || !footer) throw new Error("Could not extract shared site chrome from resources/index.html");
  return { header, footer, trackingHead, fontLinks, bodyTracking };
}

function articleHtml(item, chrome) {
  let canonical = `${SITE_URL}/resources/${item.slug}/`;
  try {
    const candidate = new URL(item.canonicalUrl);
    if (candidate.origin === new URL(SITE_URL).origin) canonical = candidate.href;
  } catch {
    // Use the local canonical URL when OCC returns a malformed or external value.
  }
  const imageMeta = `\n    <meta property="og:image" content="${escapeHtml(item.heroImageUrl || `${SITE_URL}/assets/img/og-default.jpg`)}">`;
  const hero = item.heroImageUrl ? `<figure class="content-hero-image"><img src="${escapeHtml(item.heroImageUrl)}" alt="${escapeHtml(item.heroImageAlt || item.title)}" loading="lazy"></figure>` : "";
  const schema = JSON.stringify({ "@context": "https://schema.org", "@type": "Article", headline: item.title, description: item.seoDescription, datePublished: item.publishedAt, dateModified: item.updatedAt, mainEntityOfPage: canonical, url: canonical, author: { "@type": "Organization", name: item.author }, publisher: { "@type": "Organization", name: "Herzen Co.", url: SITE_URL }, ...(item.heroImageUrl ? { image: item.heroImageUrl } : {}) }).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en">
  <head>
    ${chrome.trackingHead.trim()}
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>${escapeHtml(item.seoTitle)}</title>
    <meta name="description" content="${escapeHtml(item.seoDescription)}">
    <meta name="occ:content-id" content="${escapeHtml(item.id)}">
    <meta name="occ:revision" content="${item.revision}">
    <meta name="occ:revision-digest" content="${item.revisionDigest}">
    <link rel="canonical" href="${escapeHtml(canonical)}">
    <meta property="og:title" content="${escapeHtml(item.seoTitle)}">
    <meta property="og:description" content="${escapeHtml(item.seoDescription)}">
    <meta property="og:type" content="article">
    <meta property="og:url" content="${escapeHtml(canonical)}">${imageMeta}
    <meta name="twitter:card" content="${item.heroImageUrl ? "summary_large_image" : "summary"}">
    <link rel="icon" href="/assets/brand/icon.png" type="image/png">
    ${chrome.fontLinks}
    <link rel="stylesheet" href="/assets/css/styles.css?v=20260917legal1">
    <script type="application/ld+json">${schema}</script>
  </head>
  <body>
    ${chrome.bodyTracking.trim()}
    <a class="skip-link" href="#main">Skip to content</a>
    ${chrome.header}
    <main id="main"><article class="content-article">
      <header class="content-article-header"><div class="container container-narrow"><p class="eyebrow">${escapeHtml(item.category)}</p><h1>${escapeHtml(item.title)}</h1><p class="content-excerpt">${escapeHtml(item.excerpt)}</p><div class="content-dates"><span>Published <time datetime="${item.publishedAt}">${displayDate(item.publishedAt)}</time></span><span>Updated <time datetime="${item.updatedAt}">${displayDate(item.updatedAt)}</time></span></div></div></header>
      <div class="container container-narrow">${hero}<div class="prose">${sanitizeMarkdown(item.body)}</div><footer class="content-article-footer"><a class="story-link" href="/resources/">← All resources</a></footer></div>
    </article></main>
    ${chrome.footer}
    <script src="/assets/js/main.js?v=20260917legal1"></script>
  </body>
</html>\n`;
}

export async function fetchPublishedContent({ apiUrl, token, fetchImpl = fetch }) {
  if (!apiUrl || !token) throw new Error("OCC_CONTENT_API_URL and OCC_CONTENT_API_TOKEN are required");
  const endpoint = new URL(apiUrl);
  endpoint.searchParams.set("property", PROPERTY);
  endpoint.searchParams.set("status", "published");
  const response = await fetchImpl(endpoint, { headers: { accept: "application/json", authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`OCC content request failed (${response.status} ${response.statusText || ""})`.trim());
  return normalizePublishedItems(await response.json());
}

export async function fetchSharedPublishedContent({
  apiUrl = process.env.SUPABASE_URL, key = process.env.SUPABASE_PUBLISHABLE_KEY, fetchImpl = fetch,
} = {}) {
  if (apiUrl !== "https://cdxrdjtzmjprjabltkjw.supabase.co" || !key) {
    throw new Error("Shared V3 published-feed configuration is missing or invalid");
  }
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const endpoint = new URL(`${apiUrl}/rest/v1/published_content_feed`);
    endpoint.search = new URLSearchParams({ select: "*", property_slug: "eq.herzenco", type: "eq.article", visible: "eq.true", order: "published_at.desc,id.asc", offset: String(offset), limit: "500" }).toString();
    const response = await fetchImpl(endpoint, { headers: { apikey: key }, signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Shared V3 published-feed request failed (${response.status})`);
    const page = await response.json();
    if (!Array.isArray(page)) throw new Error("Shared V3 published-feed response must be an array");
    rows.push(...page);
    if (page.length < 500) break;
  }
  return normalizePublishedItems(rows.map((row) => ({
    id: row.id, property: row.property_slug, status: "published", slug: row.slug, title: row.title,
    body: row.body_mdx, excerpt: row.excerpt, seo_title: row.meta_title, meta_description: row.meta_description,
    published_at: row.published_at, updated_at: row.updated_at, revision: row.revision,
    revision_digest: row.revision_digest, hero_image: { url: row.hero_image_url, alt: row.json_ld?.heroImageAlt },
    final_url: `${SITE_URL}/resources/${row.slug}/`, author: row.author_name || "Herzen Co.",
  })));
}

async function previousSlugs(rootDir) {
  try { return JSON.parse(await fs.readFile(path.join(rootDir, MANIFEST), "utf8")).slugs || []; } catch { return []; }
}

export async function generateContent({ rootDir = process.cwd(), items }) {
  const resourcesPath = path.join(rootDir, "resources", "index.html");
  const template = await fs.readFile(resourcesPath, "utf8");
  const chrome = siteChrome(template);
  for (const slug of await previousSlugs(rootDir)) {
    if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) await fs.rm(path.join(rootDir, "resources", slug), { recursive: true, force: true });
  }
  for (const item of items) {
    const articleDir = path.join(rootDir, "resources", item.slug);
    await fs.mkdir(articleDir, { recursive: true });
    await fs.writeFile(path.join(articleDir, "index.html"), articleHtml(item, chrome));
  }
  await fs.writeFile(resourcesPath, replaceSection(template, RESOURCE_START, RESOURCE_END, resourceCards(items)));
  const sitemapPath = path.join(rootDir, "sitemap.xml");
  const sitemap = await fs.readFile(sitemapPath, "utf8");
  const entries = items.map((item) => `  <url><loc>${SITE_URL}/resources/${escapeHtml(item.slug)}/</loc><lastmod>${item.updatedAt.slice(0, 10)}</lastmod><changefreq>monthly</changefreq><priority>0.7</priority></url>`).join("\n");
  await fs.writeFile(sitemapPath, replaceSection(sitemap, SITEMAP_START, SITEMAP_END, entries));
  await fs.writeFile(path.join(rootDir, MANIFEST), `${JSON.stringify({ slugs: items.map((item) => item.slug) }, null, 2)}\n`);
}

export async function syncContent(options = {}) {
  const items = await fetchPublishedContent({ apiUrl: options.apiUrl ?? process.env.OCC_CONTENT_API_URL, token: options.token ?? process.env.OCC_CONTENT_API_TOKEN, fetchImpl: options.fetchImpl });
  await generateContent({ rootDir: options.rootDir, items });
  return items;
}

export function contentSyncMode({
  vercelEnvironment = process.env.VERCEL_ENV,
  apiUrl = process.env.OCC_CONTENT_API_URL,
  token = process.env.OCC_CONTENT_API_TOKEN,
} = {}) {
  const hasApiUrl = Boolean(apiUrl);
  const hasToken = Boolean(token);
  if (hasApiUrl !== hasToken) {
    throw new Error("OCC content sync configuration is incomplete");
  }
  // The repository is public. Production-only OCC credentials must never be copied into Preview,
  // where untrusted branch code could read them. A credential-free preview validates the static
  // shell and synthetic publishing tests; production still performs the authenticated full pull.
  if (vercelEnvironment === "preview" && !hasApiUrl) return "skip_preview";
  if (vercelEnvironment === "production" && hasApiUrl) {
    let endpoint;
    try { endpoint = new URL(apiUrl); }
    catch { throw new Error("OCC content sync production endpoint is invalid"); }
    const projectId = endpoint.searchParams.get("project_id") || "";
    if (
      endpoint.protocol !== "https:"
      || endpoint.hostname !== "occ.herzenco.co"
      || endpoint.pathname !== "/api/v1/content"
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(projectId)
    ) {
      throw new Error("OCC content sync production endpoint must use the canonical project-scoped OCC 2.0 API");
    }
  }
  return "required";
}

async function committedArticlesExist(rootDir, slugs) {
  if (!slugs.length) return false;
  const checks = await Promise.all(slugs.map(async (slug) => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return false;
    try {
      await fs.access(path.join(rootDir, "resources", slug, "index.html"));
      return true;
    } catch {
      return false;
    }
  }));
  return checks.every(Boolean);
}

async function runContentSyncCli() {
  try {
    const mode = process.env.SUPABASE_URL || process.env.SUPABASE_PUBLISHABLE_KEY
      ? "shared_database" : contentSyncMode();
    if (mode === "skip_preview") {
      console.log("Skipped authenticated OCC content pull for credential-free Preview build.");
      return;
    }
    const items = mode === "shared_database" ? await fetchSharedPublishedContent() : await syncContent();
    if (mode === "shared_database") await generateContent({ items });
    console.log(`Generated ${items.length} resource article(s) from ${mode === "shared_database" ? "shared V3" : "OCC"}.`);
  } catch (error) {
    const rootDir = process.cwd();
    const slugs = await previousSlugs(rootDir);
    if (slugs.length > 0 && await committedArticlesExist(rootDir, slugs)) {
      console.warn(`OCC content sync skipped (${error.message}); preserving committed resource articles.`);
      return;
    }
    throw error;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) runContentSyncCli().catch((error) => { console.error(`OCC content sync failed: ${error.message}`); process.exitCode = 1; });
