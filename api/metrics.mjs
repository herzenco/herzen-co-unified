const EVENTS = new Set(["page_viewed", "page_engagement_completed", "lead_cta_clicked", "inquiry_submitted"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export default async function handler(req, res) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "method_not_allowed" }); }
  if (process.env.VERCEL_ENV === "preview") return res.status(202).json({ ok: true, skipped: true });
  if (req.headers?.origin !== "https://www.herzenco.co") return res.status(403).json({ error: "invalid_origin" });
  if (Number(req.headers?.["content-length"] || 0) > 2048) return res.status(413).json({ error: "request_too_large" });
  let body;
  try { body = typeof req.body === "string" ? JSON.parse(req.body) : req.body; }
  catch { return res.status(400).json({ error: "invalid_json" }); }
  if (!body || typeof body !== "object" || Array.isArray(body) || JSON.stringify(body).length > 2048
    || !UUID.test(body.eventId || "") || !EVENTS.has(body.event)
    || typeof body.pagePath !== "string" || body.pagePath.length > 300 || !/^\/[a-zA-Z0-9/_-]*$/.test(body.pagePath)
    || (body.activeSeconds !== undefined && (!Number.isInteger(body.activeSeconds) || body.activeSeconds < 0 || body.activeSeconds > 86400))) {
    return res.status(400).json({ error: "invalid_metric" });
  }
  const secret = process.env.METRICS_INGEST_SECRET;
  if (!secret) return res.status(503).json({ error: "metrics_not_configured" });
  try {
    const response = await fetch("https://content.herzenco.co/api/metrics/beacon", {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secret}` },
      body: JSON.stringify({ eventId: body.eventId, event: body.event, pagePath: body.pagePath, activeSeconds: body.activeSeconds ?? 0 }),
      signal: AbortSignal.timeout(8000),
    });
    return res.status(response.ok ? 202 : 503).json(response.ok ? { ok: true } : { error: "metrics_unavailable" });
  } catch { return res.status(503).json({ error: "metrics_unavailable" }); }
}
