# Analytics tracking

The website uses first-party metrics in the shared Supabase V3 database and Vercel Web Analytics.
Mixpanel is removed. Do not reintroduce it or another analytics provider without explicit owner approval.
Google Tag Manager `GTM-K9SZRQ94` and Google Ads `AW-11011556680` require advertising consent.

## Consent and collection

- Optional analytics and advertising stay off until the visitor selects the corresponding category.
- Save privacy choices in local storage; missing or malformed preferences mean no consent.
- Start first-party page and engagement tracking independently of third-party SDKs.
- Count active time only while the page is visible and focused.
- Send only a random per-event UUID, event name, pathname, and bounded active seconds to `/api/metrics`.
- Never add visitor IDs, IP addresses, queries, form fields, or referrers to the shared metrics payload.
- The content server aggregates daily UTC counts in V3. Preview deployments skip production ingestion.

## Events

| Event | Trigger |
|---|---|
| `page_viewed` | Once per page after analytics consent |
| `page_engagement_completed` | Leaving a page after visible, focused engagement |
| `lead_cta_clicked` | Clicking a contact CTA or Herzen Co. Calendly link |
| `inquiry_submitted` | Website API confirms successful inquiry delivery |

Vercel Web Analytics loads after analytics consent and receives its existing custom `Lead CTA Clicked`
and `Lead Form Submitted` events. Google tracking loads only after advertising consent.

## Verification

Run `npm test` and `npm run build`. Verify consent gating, the absence of Mixpanel scripts and runtime
configuration, and continued first-party ingestion. Preserve all saved content and historical analytics.
