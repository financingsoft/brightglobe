# Globe Play Staff Review Console

A dedicated privileged operations web application for Globe Play listing review, appeals and trust-and-safety reports. It is a separate Next.js application and deployment surface, not an extension of the publisher portal and not a Payload CMS admin screen.

## Architecture

- Next.js App Router + TypeScript.
- Existing BrightGlobe Better Auth session and staff principal/RBAC are the only identity and authorization sources.
- Dedicated `globe-play-staff-review` Worker is the only API used by this console.
- The Worker enforces server-side RBAC, session validation, origin allowlisting, rate limits, private no-store responses and action-bound single-use TOTP.
- No direct Neon access, database credentials, staff-role provisioning, or deployment from this app.
- The browser never decides whether an action is authorized; missing permissions are returned by the API as 403.
- V1 queue search/status filters operate only on the API's current bounded response (up to 100 rows); cursor pagination, priority/risk filters and configured SLA/escalation remain open acceptance work.

## Local development

Requires Node.js 20.9+.

```bash
cp .env.example .env.local
npm install
npm run dev
npm run typecheck
npm run build
npm run test:e2e
```

The sample endpoints target the existing Staging API host. The dedicated console origin must be allowlisted in Better Auth and `STAFF_REVIEW_PORTAL_ORIGINS`. Production/Staging DNS, Worker routes, secrets, rate limiter bindings, staff role provisioning and deployment require separate operator approval.

## Security

- All pages and API requests are private, no-store and noindex.
- No public sign-up or self-service staff enrollment is exposed.
- The app reuses Better Auth email sign-in; actual staff authorization is always resolved from the server-side staff principal and current RBAC grants.
- Copyright claimant contact details require `globe.play.copyright.read`; evidence metadata requires `globe.play.evidence.read`. The Worker appends staff audit records before returning those restricted fields.
- Listing, appeal and takedown decisions obtain an operation-specific TOTP step-up grant and send it once in `X-BG-Staff-Step-Up`.
- No counter-notice, restoration, CDN purge, download authorization revocation, evidence object download, or legal SLA is implied by this UI.
- This app is not deployed or connected to a live Worker by this change.
