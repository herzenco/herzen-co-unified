import { timingSafeEqual } from "node:crypto";

export default async function handler(req, res) {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "method_not_allowed" }); }
  const expected = Buffer.from(process.env.CONTENT_PUBLISH_SECRET || "");
  const supplied = Buffer.from(String(req.headers?.authorization || "").replace(/^Bearer /, ""));
  if (!expected.length || expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) return res.status(401).json({ error: "unauthorized" });
  const hook = process.env.VERCEL_DEPLOY_HOOK_URL;
  if (!hook) return res.status(503).json({ error: "deploy_hook_not_configured" });
  try {
    const response = await fetch(hook, { method: "POST", signal: AbortSignal.timeout(10000) });
    return res.status(response.ok ? 202 : 502).json(response.ok ? { accepted: true, status: "building" } : { error: "deployment_hook_failed" });
  } catch { return res.status(502).json({ error: "deployment_hook_failed" }); }
}
