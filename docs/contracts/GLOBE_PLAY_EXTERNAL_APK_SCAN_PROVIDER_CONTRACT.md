# Globe Play — External APK Scan Provider Contract

**Status:** Proposed implementation contract for explicit product/security review  
**Scope:** Android APK malware and static-analysis orchestration after private R2 quarantine upload  
**Authority:** Subordinate to `docs/PLAY_MARKETPLACE_MASTER_CONTRACT.md` and the 12-round `docs/PLAY_MARKETPLACE_IMPLEMENTATION_PLAN.md`  
**Execution round:** Round 9 — Distribution / package security  
**Topology decision:** Existing Globe Play Cloudflare Worker + private R2 + external provider APIs. No separately operated VPS or self-hosted scanning server is required or permitted by this V1 design.

---

## 1. Decision and non-goals

1. Developer APK bytes are uploaded directly to a private R2 quarantine object using the existing authenticated, tenant-scoped, resumable upload flow.
2. After upload completion, the existing Globe Play Worker creates an idempotent scan run and calls approved external scanning-provider APIs.
3. The Worker is the orchestration and trust boundary. Provider adapters normalize submissions, asynchronous polling/callbacks, errors and evidence.
4. The original APK remains in private R2 quarantine throughout scanning and review. A scan result never moves, publishes or approves the object by itself.
5. No standalone VPS, VM, Kubernetes cluster, self-hosted MobSF/ClamAV/YARA service, public R2 bucket, or new Worker is part of this design.
6. This contract does not authorize paid provider contracts, production secrets, R2 bucket changes, production deployment, shared Neon migrations or provider submission of real developer APKs. Those require separate approval and privacy/legal review.

## 2. Runtime flow

1. Worker validates the authenticated developer, tenant ownership, upload session, declared size and completed R2 object version.
2. Worker reads trusted R2 object metadata and computes or verifies SHA-256 against the exact immutable object version. Publisher-supplied hashes are untrusted claims.
3. Worker creates a durable scan-run record/outbox event with a unique idempotency key and provider policy version. The developer upload request returns without waiting for third-party analysis.
4. An existing approved asynchronous execution path dispatches the scan. Do not add a new Queue/DO/Worker or paid Cloudflare product without a measured need, contract update and approval.
5. Each provider adapter checks an existing report by SHA-256 when supported and permitted. Otherwise it submits the exact APK bytes or uses a provider-documented private URL import.
6. Provider work is asynchronous where supported. The Worker polls with bounded backoff or receives a provider callback; callbacks are treated as untrusted until authenticated and reconciled.
7. The Worker normalizes each provider response, stores immutable evidence and updates the scan run using compare-and-set/idempotent transitions.
8. The artifact remains quarantined until independent security review and release approval satisfy their own contracts.

## 3. R2 access and data transfer

- R2 quarantine objects remain private. Never enable public bucket access for scanning.
- Preferred integration: the Worker reads the exact R2 object version and streams bytes to the provider using the provider's documented upload API. Do not buffer large APKs fully in Worker memory.
- Alternative: use a short-lived, object-scoped, read-only signed URL only when the provider explicitly documents private URL ingestion and its security/privacy terms are approved. Expiry must cover the provider fetch window but be as short as practical.
- Never pass permanent R2 URLs, account credentials, R2 S3 secrets or broad bucket credentials to providers.
- Never let a provider choose an arbitrary URL for Worker-side fetching. Reject redirects or constrain outbound destinations to configured provider origins to prevent SSRF.
- Enforce provider-specific maximum file size, request body, timeout, CPU/subrequest and response-size limits. If an APK cannot be submitted within Worker limits and no safe provider URL-import method exists, mark that provider unsupported for the file; do not silently introduce a VPS fallback.
- Provider upload success is not scan completion. Persist provider job ID and poll/callback state separately.

## 4. Provider selection and reuse requirements

Candidate providers are evaluation targets, not pre-approved vendors:

| Candidate | Potential capability | Required verification before activation |
|---|---|---|
| VirusTotal | Multi-engine reputation and file analysis; documented file upload and SHA-256 report APIs | Public API is explicitly non-commercial; submitted/queried indicators can enter the shared VirusTotal dataset. Do not send confidential developer APKs through ordinary community/public API. Consider only a separately contracted private service after written confirmation of sample confidentiality, data use and retention. Official docs: [public vs private API](https://docs.virustotal.com/docs/difference-public-private), [file upload URL](https://docs.virustotal.com/reference/files-upload-url). |
| Koodous | Android-focused APK repository, static/dynamic/YARA analysis and SHA-256 lookup | API supports APK upload and analysis requests; published quota tiers show free analysis requests are unavailable and paid tiers have explicit limits. Upload inserts the sample into Koodous' APK platform; do not submit confidential/private developer APKs until sample visibility, redistribution, retention and commercial terms are contractually clear. Official docs: [APK API](https://docs.koodous.com/api/apks.html), [quotas](https://docs.koodous.com/quotas.html). |
| OPSWAT MetaDefender Cloud | Multi-engine file scanning, hash lookup and report/webhook retrieval | Official API documents file upload via `POST /file`, asynchronous report retrieval by `data_id`, webhooks and hash lookup. No direct private R2 URL-pull capability is assumed from these endpoints; Worker should submit bytes unless vendor documents another supported ingestion path. Confirm commercial plan, sample privacy/region, engine coverage, limits, cost and report SLA. Official docs: [API v4](https://opswat.developerhub.io/docs/mdcloud/metadefender-cloud-api-v4). |
| Other qualified providers | Malware reputation or Android-specific analysis | Same legal, privacy, API, security, accuracy, operational and cost checklist. |

GitHub source code is not itself a hosted scanning API. MobSF, ClamAV, YARA, JADX, Apktool, Androguard and Quark-Engine are software components that generally require a runtime or service; they are not assumed to be callable as public hosted APIs. They may be reconsidered only through a separately approved architecture decision, not silently self-hosted.

Provider onboarding must record official API documentation URL, vendor/legal entity, product and plan, API version, commercial-use permission, data-processing terms, sample-sharing default, data residency, retention/deletion, incident notification, quotas, rate limits, maximum file size, supported formats, price model, SLA/support, callback authentication and exit/replacement path. Current public documentation confirms file-upload workflows for VirusTotal and OPSWAT and upload/analysis workflows for Koodous; it does not establish that any of them can privately fetch a Globe R2 URL. Therefore URL-pull is an optional capability only after explicit vendor documentation and testing; the default design is Worker-mediated file submission.

## 5. Provider adapter contract

Each adapter implements a provider-neutral lifecycle:

- `lookupBySha256(sha256)` — optional, only if report reuse is permitted and report freshness/provenance is known.
- `submit(stream, metadata, idempotencyKey)` or documented private-URL submission.
- `getStatus(providerJobId)` — bounded asynchronous status query.
- `verifyCallback(headers, rawBody)` — provider-specific signature/authentication and timestamp/replay validation.
- `normalizeResult(rawResult)` — map to the common evidence schema while retaining provider-specific evidence references.
- `health/capability metadata` — API version, file-size limit, supported file type, quota and configured timeout.

Provider API keys are stored only as Worker secrets. They must never be returned to developers, written to logs, stored in client configuration or exposed in error payloads.

## 6. Common scan state and evidence

Recommended run states:

- `queued`
- `submitting`
- `provider_pending`
- `partially_completed`
- `completed`
- `manual_review`
- `rejected`
- `failed`
- `expired`

A provider-level result distinguishes `clean`, `malicious`, `suspicious`, `unsupported`, `error` and `pending`. Missing, stale, malformed, unsupported or failed results are never interpreted as clean.

Every result is bound to:
- immutable artifact ID and exact R2 object key + object version/ETag;
- verified SHA-256 and file size;
- package name, version/versionCode and signing-certificate fingerprint where extracted;
- scan-run ID, nonce, idempotency key and creation/completion timestamps;
- provider identity, API/product version, job ID and plan/policy version;
- engine verdicts, detection counts where available, normalized findings and restricted raw-report reference/hash;
- callback verification result or polling provenance.

Evidence is append-only. A new APK object version or different SHA-256 invalidates prior scan evidence. Re-scans create a new scan run and preserve historical results.

## 7. Verdict policy and fail-closed behavior

- A single provider's clean verdict is not sufficient to certify safety.
- The provider policy must define the required independent provider set, minimum successful coverage, stale-report age and risk thresholds before production activation.
- Confirmed malicious detection causes quarantine retention and security review/rejection according to the approved risk policy.
- Suspicious, conflicting or high-risk results route to `manual_review`.
- Provider timeout, quota exhaustion, unavailable API, unsupported size/type, invalid callback, missing report or partial coverage cannot produce `SCAN_PASSED`.
- No automatic release, artifact promotion, listing approval or distribution authorization follows from a scan result.
- Human security decisions and release approval remain separate state transitions with their own RBAC, audit and (where required) four-eyes controls.

## 8. Async reliability, abuse and cost controls

- Use existing outbox/idempotent job patterns. Duplicate events and callbacks must not create duplicate billable submissions where provider idempotency or SHA-256 lookup can prevent them.
- Apply per-provider concurrency, rate, daily/monthly cost and per-tenant quotas; expose queue lag, pending age, success/error rates and estimated spend.
- Use bounded retries with exponential backoff and jitter; retry only transient errors. Do not retry permanent rejection, invalid file or policy denial.
- Add circuit breakers and provider health status. Provider outages must not block R2 upload completion, but the artifact stays quarantined.
- Poll with bounded backoff and maximum scan age; dead-letter/expired jobs require operator visibility and explicit retry policy.
- Never send developer APKs to public/community/free tiers unless their terms explicitly allow commercial processing and sample confidentiality meets Globe requirements.
- Do not upload a sample to multiple vendors until the developer-facing privacy notice, vendor terms and data-processing basis allow it. Minimize metadata sent to providers.

## 9. Security and privacy requirements

- Treat APKs and all provider responses as untrusted input.
- Provider callbacks must authenticate cryptographically where supported, verify timestamp/nonce, reject replay, enforce body limits and bind to the exact outstanding provider job and artifact hash.
- Do not accept a provider callback as authority to change artifact approval or release state.
- Restrict provider egress to configured HTTPS origins; protect against SSRF, redirects, DNS rebinding and credential exfiltration.
- Do not log APK contents, signed URLs, secrets, full private reports or unnecessary developer metadata.
- Define retention/deletion for provider reports and R2 quarantine samples, including rejected and expired uploads.
- Report access is private, tenant/security-role scoped and audited. Developer-visible summaries must not disclose internal detection heuristics or other vendors' confidential data.
- Provider disagreement, false positive, appeal, re-scan and security incident paths must be defined before launch.

## 10. Acceptance tests

- R2 private object cannot be fetched anonymously; scanning does not change bucket/public access.
- Worker submits only the exact object version whose SHA-256 is recorded.
- Large-file transfer stays within documented Worker memory/body/CPU/subrequest limits; no full-file buffering.
- Provider API keys never appear in logs, response bodies, source or client bundles.
- Duplicate upload-completion events, outbox deliveries, provider callbacks and polling results are idempotent.
- Invalid signatures, replayed callbacks, mismatched job IDs, mismatched SHA-256 and stale reports are rejected.
- Timeout, quota, provider outage, unsupported file size, malformed report and partial engine results all fail closed.
- Provider conflict routes to manual review; malicious verdict cannot promote an artifact.
- Scan evidence is immutable and tied to provider/API/rule versions and exact R2 object version.
- No scan verdict can independently approve an artifact or release.
- Cost/quota limits, provider circuit breakers, queue lag and expired jobs are observable.
- Vendor commercial rights, privacy/data processing, sample sharing, residency and retention are approved before real APK submission.

## 11. Explicit non-goals

- No standalone VPS, VM, Kubernetes, self-hosted MobSF, ClamAV, YARA or reverse-engineering farm.
- No direct provider-to-public-R2 integration.
- No public quarantine bucket or permanent public APK URL.
- No automatic security certification or release approval from provider scores.
- No Production deployment, provider secret provisioning, vendor purchase, R2 configuration change or shared database migration under this contract alone.
