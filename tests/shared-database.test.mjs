import test from "node:test";
import assert from "node:assert/strict";
import metrics from "../api/metrics.mjs";
import rebuild from "../api/content-rebuild.mjs";
import { fetchSharedPublishedContent } from "../scripts/sync-content.mjs";
process.env.VERCEL_ENV = "production";
const response = () => ({ status(n) { this.code = n; return this; }, json(body) { this.body = body; return this; }, setHeader() {} });
const event = { eventId: "11111111-1111-4111-8111-111111111111", event: "page_viewed", pagePath: "/resources/test/" };

test("metrics reject cross-origin and malformed requests before forwarding", async () => {
  const res = response(); await metrics({ method: "POST", headers: { origin: "https://elsewhere.test" }, body: event }, res);
  assert.equal(res.code, 403);
  const invalid = response(); await metrics({ method: "POST", headers: { origin: "https://www.herzenco.co" }, body: null }, invalid);
  assert.equal(invalid.code, 400);
});
test("metrics forward only allowed non-personal fields", async () => {
  const original = globalThis.fetch; process.env.METRICS_INGEST_SECRET = "test-metrics";
  try {
    globalThis.fetch = async (_url, request) => {
      const data = JSON.parse(request.body); assert.deepEqual(Object.keys(data).sort(), ["activeSeconds", "event", "eventId", "pagePath"]);
      assert.equal(request.headers.authorization, "Bearer test-metrics"); return { ok: true };
    };
    const res = response(); await metrics({ method: "POST", headers: { origin: "https://www.herzenco.co" }, body: { ...event, email: "ignored@example.test" } }, res);
    assert.equal(res.code, 202);
  } finally { globalThis.fetch = original; delete process.env.METRICS_INGEST_SECRET; }
});
test("rebuild requires the scoped content secret", async () => {
  process.env.CONTENT_PUBLISH_SECRET = "test-publish";
  try { const res = response(); await rebuild({ method: "POST", headers: {} }, res); assert.equal(res.code, 401); }
  finally { delete process.env.CONTENT_PUBLISH_SECRET; }
});
test("shared feed pagination preserves every published article", async () => {
  let calls = 0;
  const makeRow = (n) => ({ id: String(n), property_slug: "herzenco", slug: `article-${n}`, title: `Article ${n}`, body_mdx: "Body", excerpt: "Excerpt", revision: 1, revision_digest: "a".repeat(64), published_at: "2026-10-01T00:00:00Z", updated_at: "2026-10-01T00:00:00Z" });
  const items = await fetchSharedPublishedContent({ apiUrl: "https://cdxrdjtzmjprjabltkjw.supabase.co", key: "public-test", fetchImpl: async (url, options) => {
    assert.equal(url.searchParams.get("visible"), "eq.true"); assert.equal(url.searchParams.get("property_slug"), "eq.herzenco");
    assert.equal(url.searchParams.get("type"), "eq.article"); assert.equal(options.headers.apikey, "public-test");
    calls++; return { ok: true, json: async () => calls === 1 ? Array.from({ length: 500 }, (_, n) => makeRow(n)) : [makeRow(500)] };
  } });
  assert.equal(calls, 2); assert.equal(items.length, 501);
});
