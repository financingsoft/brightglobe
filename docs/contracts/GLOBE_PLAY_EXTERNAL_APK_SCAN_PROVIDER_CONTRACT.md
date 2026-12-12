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
| VirusTotal | Multi-engine reputation and file analysis; documented file upload and SHA-256 report APIs | Public API is explicitly non-commercial. Standard submissions are distinct from Private Scanning: Private Scanning is privacy-preserving and samples are not shared with other users/partners, but its reports do **not** include partner multi-antivirus verdicts. Therefore it does not by itself satisfy Globe's multi-engine antivirus requirement. Consider only a separately contracted product after written confirmation of commercial use, confidentiality, exact verdict coverage, data use and retention. Official docs: [public vs private API](https://docs.virustotal.com/docs/difference-public-private), [Private Scanning](https://docs.virustotal.com/docs/private-scanning), [Private Files API](https://docs.virustotal.com/reference/private-files-api). |
| Koodous | Android-focused APK repository, static/dynamic/YARA analysis and SHA-256 lookup | API supports APK upload and analysis requests, but Koodous' terms say uploaded samples are shared with service partners and contributors grant broad rights to host/use/share samples; submit only samples the owner is authorized and willing to share publicly. **Exclude from confidential/commercial developer APK scanning by default.** Could be an optional opt-in reputation lookup only if developer consent and legal review explicitly permit sample contribution. Official docs: [APK API](https://docs.koodous.com/api/apks.html), [terms](https://koodous.com/terms). |
| OPSWAT MetaDefender Cloud | Multi-engine file scanning, hash lookup, asynchronous report and webhook APIs | Strongest initial commercial evaluation candidate, not yet selected. API documents `POST /file`, `GET /file/{data_id}`, webhook status and `GET /hash/{hash}`; API key metadata exposes upload limits and `enforce_private_scan`. Public licensing page lists Standard/Professional/Enterprise limits of 140 MB/256 MB/1 GB+, 10/15/23 engines, and 75/150/500 requests per minute; API docs also describe 30+ engines, so the exact engine count/coverage must be confirmed for the quoted plan. Private scanning/processing and encryption appear in the licensing feature matrix, but tier eligibility and sample-retention guarantees need written confirmation. No direct private R2 URL-pull capability is assumed; Worker submits the exact object stream. Official docs: [API v4](https://www.opswat.com/docs/mdcloud/metadefender-cloud-api-v4), [licensing and limits](https://www.opswat.com/products/metadefender/cloud). |
| Other qualified providers | Malware reputation or Android-specific analysis | Same legal, privacy, API, security, accuracy, operational and cost checklist. |

GitHub source code is not itself a hosted scanning API. MobSF, ClamAV, YARA, JADX, Apktool, Androguard and Quark-Engine are software components that generally require a runtime or service; they are not assumed to be callable as public hosted APIs. They may be reconsidered only through a separately approved architecture decision, not silently self-hosted.

Provider onboarding must record official API documentation URL, vendor/legal entity, product and plan, API version, commercial-use permission, data-processing terms, sample-sharing default, data residency, retention/deletion, incident notification, quotas, rate limits, maximum file size, supported formats, price model, SLA/support, callback authentication and exit/replacement path. Current public documentation confirms file-upload workflows for VirusTotal and OPSWAT and upload/analysis workflows for Koodous; it does not establish that any of them can privately fetch a Globe R2 URL. Therefore URL-pull is an optional capability only after explicit vendor documentation and testing; the default design is Worker-mediated file submission. OPSWAT is the first vendor to request a commercial/private-processing quote and technical proof-of-concept for, but no vendor is approved until the quote and data-processing terms are accepted. Before implementation, obtain written answers on APK/DEX/Android-specific support, whether APK internals are unpacked/scanned, exact antivirus engine roster and licenses, private scan enforcement and partner sharing, data residency/retention/deletion, processing region, file-size cap, streaming upload behavior, webhook authentication, SLA, per-file/API billing and volume discounts. The public product page's engine-count summary and API guide's 30+ statement are not identical; bind the implementation to the contracted plan's actual capabilities rather than marketing headline counts.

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

---

## 12. Round 9 multi-provider product decision amendment — 2026-12-10

**Decision:** Globe Play will implement a provider-neutral scanning platform that can integrate multiple independent commercial scanning APIs. The adapter registry is extensible beyond three vendors, while the initial product scope is capped at **one primary and up to two supplementary providers**. This is a capability limit for the initial rollout, not a permanent architectural limit.

### 12.1 Initial provider portfolio

| Role | Candidate | Initial decision | Boundary |
|---|---|---|---|
| Primary multi-engine malware scanning | OPSWAT MetaDefender Cloud | First commercial integration candidate; implementation adapter may be built, but activation is blocked on a signed commercial plan and privacy/security review | Must verify the contracted engine roster, private-scan enforcement, APK handling, file-size/streaming limits, retention, region, SLA and price |
| Supplementary threat intelligence/private analysis | VirusTotal Private API / Private Scanning product | Optional second adapter after commercial entitlement and data-processing terms are verified | Private Scanning is not partner multi-antivirus scanning; never count it as an independent multi-engine antivirus provider or equate its verdict with OPSWAT coverage |
| Supplementary mobile application security analysis | Ostorlab | Optional third adapter; discovery/technical qualification only until a supported commercial API, automation entitlement, APK coverage and pricing are confirmed in writing | Do not claim an API capability from the existence of a hosted dashboard; no production activation without documented API and contract evidence |

Koodous remains excluded from confidential/commercial developer APK submission by default because its sample-sharing terms are incompatible with private developer uploads unless a separate, explicit opt-in and legal approval establish otherwise. Public VirusTotal API and other free/community tiers whose terms prohibit commercial use or confidential sample handling are prohibited for production scanning.

### 12.2 Provider portfolio and policy behavior

1. Provider adapters are independent modules behind a provider registry. Adding, disabling, replacing or upgrading a vendor must not change the developer upload API, artifact state machine, security approval API or release API.
2. The policy engine selects providers by file type/size, risk tier, region, tenant policy, provider capability/health, contract entitlement and cost budget. It must not silently fall back to a provider with weaker confidentiality or commercial rights.
3. The default standard policy uses the approved primary provider. Enhanced policy may add a separately approved supplementary provider. Maximum policy may use up to three approved providers for elevated-risk artifacts or controlled sampling. Exact policy thresholds and required provider coverage are versioned and security-owned.
4. A supplementary provider with a different capability class (for example, static/dynamic mobile security analysis or private threat intelligence) is not counted as an independent antivirus engine or as a second independent multi-engine scan.
5. A scan run records the policy version, selected provider set, selection reason, required coverage and expected cost ceiling before any billable submission.
6. Provider failure, timeout, quota exhaustion, unsupported APK, incomplete report or disagreement remains non-passing. The system records partial coverage and routes to retry or manual security review; it never treats a missing provider as clean.
7. A provider may be disabled immediately by an operator kill switch. Existing evidence remains immutable and attributable to the provider/version that produced it. New runs follow the current policy version.
8. A new provider can be added only after the onboarding checklist in §4 is complete: commercial-use rights, DPA/privacy, sample-sharing, data residency, retention/deletion, API/version, APK support, exact capabilities, limits, callback authentication, cost, SLA, incident notice, security review and exit path.

### 12.3 Unified evidence and cost accounting

Each provider job stores its provider role/capability class separately from its verdict. Normalized evidence must preserve:
- vendor, product, API version and contracted plan identifier (non-secret);
- provider role and capability class (multi-engine malware, threat intelligence, mobile app security);
- scan policy version and whether this provider was required or supplementary;
- exact artifact ID, immutable R2 object version/ETag, verified SHA-256 and size;
- provider job/report identifier, submission and completion times, status and normalized findings;
- coverage metadata, engine counts/identifiers when contractually disclosable, report freshness and provenance;
- estimated and, when available, actual cost, currency and billing unit;
- restricted raw-report reference/hash and callback/polling verification provenance.

Provider-specific raw reports remain private, access-controlled and retention-governed. Public/developer-facing output exposes only approved, sanitized status and actionable remediation; it never exposes API credentials, confidential engine details, other tenants' data or raw reports.

### 12.4 Implementation and activation gates

- Build the generic adapter/registry, policy selection, normalized evidence, bounded asynchronous orchestration, provider health, circuit breakers and cost accounting without requiring live vendor credentials.
- Implement contract-tested provider adapters using sanitized fixtures and mocked HTTP; no real developer APKs or live billable submissions during ordinary CI.
- OPSWAT is the first adapter target. VirusTotal and Ostorlab adapters are conditional on current official API documentation and commercial entitlement verification; unsupported capabilities must be explicit rather than simulated.
- Provider secrets are added only through approved environment secret management after vendor, Security and Privacy/Legal approval. Never commit secrets or add them to database rows.
- Provider purchase, production secret provisioning, real APK submission, Staging/Production deployment and database migration remain separate approvals.
- A vendor's marketing claims or a passing mock test do not satisfy procurement, privacy, security, operational or Staging acceptance.

### 12.5 Acceptance additions

- Tests prove one, two and three-provider policies, capability-aware selection, duplicate-job idempotency, per-provider cost ceilings, timeout/partial coverage, provider disablement and replacement without changing public API contracts.
- Tests prove that supplementary threat-intelligence/mobile-analysis results cannot satisfy a required multi-engine malware coverage gate.
- Tests prove no provider with unapproved commercial/privacy status can receive bytes or signed URLs.
- Provider adapters are independently contract-tested for request signing, upload limits, asynchronous status, callback authentication/replay protection, normalization and malformed responses.
- The initial rollout is not launch-ready until at least one contracted private-processing primary provider is approved and its exact commercial capabilities are evidenced; the number of configured adapters alone is not an acceptance metric.
### 12.6 Existing-Worker asynchronous dispatch decision

Repository preflight found that artifact upload completion already writes the durable `artifact.upload.quarantined.v1` event into `marketplace.domain_outbox`, but the current repository has no evidenced consumer for that event. A scan adapter alone would therefore never be invoked reliably.

To close this gap without adding infrastructure, Round 9 will add a scheduled handler to the existing `globe-play-private` Worker and use the existing `domain_outbox` lease fields. This is an additional trigger on the existing Worker, not a new Worker, Queue, Durable Object, database, or paid Cloudflare product.

- The scheduled handler claims only `artifact.upload.quarantined.v1` rows using a short lease, bounded batch size and `FOR UPDATE SKIP LOCKED`; it must not consume or mutate projection, listing or media events.
- The handler validates event schema and re-reads the upload session plus exact R2 object version before creating provider jobs. It does not trust event payload fields as authority.
- Provider submission is idempotent per upload session, immutable object version, SHA-256, provider and policy version. A lease expiry/retry cannot create a second billable provider job when the prior submission has a durable provider job ID.
- Each scheduled invocation has strict batch, wall-clock, outbound-request and per-provider concurrency limits. It releases or advances leases transactionally and records bounded retry metadata; permanent policy/format failures become visible manual-review or failed states, never clean.
- The existing private Worker cron is the only dispatcher. Provider callbacks, when supported and verified, update only the matching provider job; bounded polling is performed by later scheduled invocations for providers without callbacks.
- The scheduled path uses the same existing Worker bindings and database role; no broader Developer Worker permission is introduced. The required least-privilege grants must be added to the draft migration and validated in disposable PostgreSQL before any shared Staging migration.
- If the scheduled handler, database, R2 binding or provider configuration is unavailable, artifacts remain private and quarantined. No synchronous upload request may promote an artifact or claim a successful scan.

Official API qualification update: Ostorlab documents an authenticated GraphQL API at `https://api.ostorlab.co/apis/graphql_token/` with multipart file upload and mobile scan creation/progress/report operations. This establishes technical API availability, not a commercial quote, SLA, data-processing approval or production entitlement. Its adapter may be implemented against documented operations with sanitized fixtures, but activation remains gated on those commercial/privacy approvals. See [Ostorlab API documentation](https://docs.ostorlab.co/api/).

### 12.7 Dispatch acceptance additions

- A completed quarantine event is eventually claimed by the same private Worker's scheduled handler, and unrelated outbox event types remain untouched.
- Concurrent scheduled invocations cannot claim the same unexpired lease; expired leases recover without duplicate provider billing.
- Provider submission state and provider job ID are persisted before the outbox event is acknowledged as dispatched.
- A failed/expired scan dispatch cannot transition the artifact to clean, approved or distributable.
- The cron handler respects a bounded execution budget and leaves remaining events for a later invocation.
## Implementation status — Round 9 code

The repository now contains provider-neutral capability selection and a registry, plus these API adapters:

- **OPSWAT MetaDefender Cloud v4** — primary multi-engine malware adapter. The existing private Worker scheduled path submits only bounded APKs (maximum 32 MiB) after exact R2 ETag/size checks, SHA-256 verification and ZIP magic validation. The adapter uses the documented file submission and report endpoints.
- **VirusTotal Private Scanning v3** — supplementary contextual-analysis adapter only. It uses the private upload and private-analysis endpoints and disables sandbox internet access. Retention and data-residency commitments must be verified in the vendor contract; the adapter does not send undocumented retention or region parameters. Its result is explicitly informational and contextual_analysis; it must never count as partner antivirus coverage. VirusTotal documents that private analyses omit partner antivirus verdicts and that private scanning requires a paid license: https://docs.virustotal.com/docs/private-scanning and https://docs.virustotal.com/reference/private-files-api.
- **Ostorlab GraphQL mobile scan** — supplementary Android static/mobile-security adapter. It uses the documented createMobileScan multipart upload and scan progress/ticket queries. Its result is also informational and contextual_analysis, not a malware-clean verdict. Official API reference: https://docs.ostorlab.co/api/.

The scheduled dispatch/poll path currently activates only the OPSWAT adapter. VirusTotal Private and Ostorlab adapters and capability composition are implemented and fixture-tested, but their scheduled job submission/polling integration remains incomplete. No provider is enabled by default: the operator-controlled provider-health row defaults to disabled, and separate commercial/private-processing approval, credentials, file-size limit, estimate and cost ceiling are required. Do not mark the multi-provider rollout complete until all configured adapters are wired through durable job submission/polling and the policy evaluator.

The current Worker upload path deliberately holds APKs above its 32 MiB bounded-memory limit for manual review; it does not buffer large R2 objects into Worker memory or fall back to a new server.
### Implemented policy semantics

- Standard requires two independent providers with the multi_engine_malware capability before a clean policy result can be returned.
- Enhanced requires the Standard malware coverage plus mobile_static_analysis coverage.
- Maximum requires three independent multi-engine malware providers plus private_reputation and mobile_static_analysis coverage.
- Contextual providers (VirusTotal Private and Ostorlab) can add findings but cannot satisfy independent malware-provider count. Any malicious malware verdict rejects; missing, pending, unsupported, inconsistent or suspicious evidence remains manual review.
- The current qualified adapter set contains only one multi-engine provider candidate, so Standard, Enhanced and Maximum cannot produce a clean overall policy result today. This is intentional fail-closed behavior.

OPSWAT activation also requires a live API-key metadata preflight: the adapter calls GET /apikey/ and GET /apikey/limits/status and refuses to submit any APK unless the API-key metadata identifies a paid account with a future expiration date, enforce_private_scan is true at the API-key or organization level, the account upload-size entitlement covers the file, and remaining Prevention API quota and throttling allowance are positive. Private processing is off by default in MetaDefender Cloud, so an approval flag alone is not sufficient. See the official secure configuration guide and API-key metadata reference: https://www.opswat.com/docs/mdcloud/operation/secure-configuration-guide--metadefender-cloud and https://www.opswat.com/docs/mdcloud/metadefender-cloud-api-v4.


OPSWAT APK manifest lookup is now used after a clean malware scan to extract the package identifier, version name/code, SDK levels, debuggable flag and requested permissions from the verified SHA-256. The adapter checks remaining reputation quota before this lookup. A missing manifest, package mismatch, debuggable build or absent signer-certificate fingerprint forces manual review; the documented manifest response does not provide a signing-certificate fingerprint, so signer continuity is still not implemented. Official endpoint: https://www.opswat.com/docs/mdcloud/metadefender-cloud-api-v4/hash-apkmanifest.


OPSWAT submission must explicitly set `samplesharing: 0` on every `POST /v4/file` request. When the approved private-processing option is enabled, it also sets `privateProcessing: 1`, which restricts result visibility to the submitting API key. These request flags are mandatory in addition to checking the paid account, private-scan entitlement, expiration and file-size allowance. The implementation is aligned to the current OPSWAT API v4 documentation: `GET /apikey/`, `GET /apikey/limits/status`, `POST /file`, and `GET /hash/{apk_hash}/apk-manifest`.


## 12.8 Additional commercial multi-engine provider qualification — 2026-12-10

**Purpose:** qualify a second independent multi-engine malware-scanning API without weakening the current fail-closed policy or assuming that a public API page proves commercial entitlement.

### Candidate: AttachmentScanner

Official technical documentation:
- API reference: https://www.attachmentscanner.com/docs/api.html
- Product overview: https://www.attachmentscanner.com/
- API regions documented by the vendor: US (AWS us-east-1), EU (AWS eu-west-1), Australia (AWS ap-southeast-2).

Publicly documented capabilities suitable for a technical proof-of-concept:
- REST API with bearer-token authentication.
- Multipart file upload and asynchronous scan creation; scan status can be polled by scan ID.
- Normalized statuses: `ok`, `found`, `warning`, `pending`, `failed`.
- The vendor advertises multiple commercial antivirus engines per scan and per-engine match names in the consolidated result.
- Documented maximum file size is 256 MB, subject to account/support confirmation; default API rate limit is 10 requests/minute.
- The current Security and Privacy Policy says file contents are held only on the scanning server for the duration of the scan and deleted as soon as scanning completes; scan metadata may be retained for up to 12 months and may be transferred to the US for dashboard display. The current Terms and Conditions do not state a 24-hour file-retention period. Do not repeat the earlier 24-hour claim; obtain signed DPA/order-form confirmation of the file-deletion SLA and metadata handling.
- The API documentation includes polling and callbacks. Callback authentication/signature verification is not established by the public API reference; do not accept callbacks until the vendor supplies a verifiable authentication mechanism. Polling is the default integration path.

**Qualification status: candidate only — not approved, not activated, and not a production dependency.** Public materials do not yet establish the exact commercial engine roster and licensing rights for Globe Play APK processing, Android APK/DEX coverage, false-positive handling, DPA/subprocessor list, breach notification, retention/deletion guarantees, regional processing guarantees, SOC 2/ISO evidence, SLA, support, liability, price/volume tiers, or a signed commercial right to use/resell scan results in Globe Play. Obtain written answers and legal/security approval for all of these before uploading any developer APK. Do not use the free trial or public endpoint with real developer artifacts.

### Candidate comparison and next action

| Candidate | Role | Current disposition | Blocking evidence |
|---|---|---|---|
| OPSWAT MetaDefender Cloud | Primary multi-engine | Existing adapter candidate; paid private-scan entitlement and vendor approval still required | Contracted commercial engine roster, APK handling, private processing enforcement, retention, region, limits, SLA and price |
| AttachmentScanner | Potential second independent multi-engine provider | Prioritize vendor due diligence and sanitized EICAR-only API proof-of-concept after approval | Signed commercial terms/DPA, named licensed engine roster, Android APK coverage, deletion SLA discrepancy, callback authentication, region and SLA |
| VirusTotal Private Scanning | Supplementary private contextual analysis | Existing adapter; never counts as partner multi-engine AV coverage | Commercial entitlement, DPA, retention, region and price |
| Ostorlab | Supplementary mobile application security analysis | Existing adapter; never counts as partner multi-engine AV coverage | Commercial API entitlement, APK support/coverage, DPA, retention, region, SLA and price |
| PolySwarm | Alternative threat-intelligence / multi-engine marketplace candidate | Discovery only; do not treat as a qualified private scanning API | Private-community terms, artifact retention, engine composition/independence, commercial price, Android APK handling and data-processing terms |

PolySwarm API documentation: https://docs.polyswarm.io/customers/polyswarm-rest-api-v3/. Its private-community workflow and configurable artifact expiration require separate privacy/legal review; it is not automatically interchangeable with a confidential upload-only scanning service.

### Policy invariant

The existing policy remains unchanged: Standard requires two independent providers with `multi_engine_malware` coverage; Enhanced additionally requires mobile static analysis; Maximum additionally requires private reputation and the configured higher independent-provider threshold. VirusTotal Private and Ostorlab contextual results do not satisfy the independent multi-engine count. Until a second independent multi-engine provider is commercially and privately qualified and wired into durable dispatch/polling, every insufficient-coverage result remains `manual_review`; no APK can be marked scan-passed from one clean provider.

### Technical qualification acceptance

- Add a provider adapter only after reviewing the complete API schema and obtaining security approval for the chosen region and upload method.
- Use a sanitized EICAR fixture only for initial end-to-end API validation; never upload a developer APK during qualification.
- Verify returned SHA-256 against the exact immutable artifact hash; a missing or mismatched hash is non-passing.
- Treat `warning`, `pending`, `failed`, malformed results, truncated engine results and unknown statuses as non-passing.
- Preserve the provider's engine-level matches and provenance as immutable evidence. A single aggregate `ok` result without independently attributable engine coverage cannot satisfy the multi-engine policy.
- Use bounded polling, per-provider concurrency/rate/cost limits, idempotency and provider health/kill-switch controls.
- Ignore callbacks until cryptographic or equivalent vendor-documented authenticity, replay protection and artifact/job binding can be verified.
- Keep provider activation disabled until signed commercial terms, DPA/privacy review, engine roster and retention/deletion evidence are recorded in the provider onboarding register.


## 12.9 AttachmentScanner legal and technical due-diligence correction — 2026-12-10

A second review of the vendor's current first-party legal pages materially changes the qualification assessment. The previous §12.8 statement that the Terms and Conditions promise deletion within 24 hours is incorrect and is superseded by this section.

### Verified first-party disclosures

- The Security and Privacy Policy (last updated 2026-11-08) says uploaded file contents are held on the scanning server only for the duration of the scan and deleted when the scan completes. It separately says scan metadata (filename, size, hashes, result and timestamps) is retained for up to 12 months, and that metadata may be transferred to the United States for dashboard display even when the scan cluster is in another region.
- The same policy identifies a standard DPA as available on request, and lists AWS, Heroku/Salesforce, Crunchy Data, Chargebee, Intercom and CloudMailin as subprocessors.
- The current Terms and Conditions do not state a 24-hour deletion commitment. They grant the vendor a broad, perpetual, worldwide, transferable, royalty-free licence to use, store, archive, reproduce, distribute and sublicense User Content for operating the Web App. They also refer to scanning-engine terms as Bitdefender EULA and ClamAV GNU licence, and exclude most business liability while disclaiming a warranty for scan results.
- The vendor's current marketing page advertises multiple commercial antivirus engines on paid plans and presents three example engine match names. Its public Terms' engine reference to Bitdefender and ClamAV does not establish the actual current commercial engine roster, the exact plan-to-engine mapping, or the independent engine count. This inconsistency must be resolved in a signed order form and technical schedule before it can count as an independent multi-engine provider.
- The public pricing page currently distinguishes a $99/month Startup plan with a "Standard scanning engine" from the $249/month Professional plan with "Commercial scanning engines"; higher tiers are also advertised. Do not assume the low-cost plan satisfies the multi-engine policy.

### Revised qualification status

**Remain discovery-only; do not implement or activate the provider adapter yet.** The candidate remains technically interesting, but it is not currently qualified for confidential developer APKs. Required written clarifications are:

1. Exact engine vendor/product roster, count, licensing and plan mapping, including whether Bitdefender and ClamAV are the only engines in any tier and whether results expose attributable per-engine evidence.
2. Whether the vendor's perpetual User Content licence is narrowed by the DPA/order form for customer APKs to strictly necessary malware analysis, with no unrelated use, training, sublicensing or archival.
3. Signed DPA, complete subprocessors and processing locations, metadata transfer controls, deletion SLA for both bytes and metadata, backup/log retention and deletion confirmation.
4. Contractual breach notification, confidentiality, security controls/evidence, SLA, support, liability allocation and false-positive/appeal handling.
5. Android APK/DEX unpacking and coverage, file-size entitlement, multipart streaming limits, rate limits and regional routing for the exact selected plan.
6. A documented API method to identify the contracted plan/engine coverage and obtain independently attributable engine evidence. An aggregate `ok` status alone is not enough to satisfy Globe Play's two-provider Standard policy.

Until these are resolved, AttachmentScanner cannot be counted as the second independent multi-engine provider. Keep all policy outcomes fail-closed and do not send real developer artifacts or billable scans.

First-party references:
- Security and Privacy Policy: https://www.attachmentscanner.com/privacy
- Terms and Conditions: https://www.attachmentscanner.com/terms
- Plans and Pricing: https://www.attachmentscanner.com/plans-and-pricing
- API reference: https://www.attachmentscanner.com/docs/api.html


## 12.10 Round 9 policy implementation conformance finding — 2026-12-10

Source-level inspection of the merged Round 9 provider registry, dispatcher, poller and fixture tests found a policy-evaluator mismatch. This is an implementation defect against the already approved §12.2/§12.5 policy semantics, not a product-policy change.

### Existing contract semantics remain authoritative

- Standard: at least two independent providers with `multi_engine_malware`.
- Enhanced: all Standard requirements, plus completed `mobile_static_analysis` evidence.
- Maximum: at least three independent `multi_engine_malware` providers, plus completed `private_reputation` and `mobile_static_analysis` evidence.
- VirusTotal Private and Ostorlab are contextual capability providers only; neither can count toward the multi-engine provider minimum.
- Missing or incomplete required capability evidence must remain `manual_review`; a malicious result remains `rejected`.

### Observed implementation gap

In `backend/src/marketplace/apk-scan-providers.ts`:

1. `selectScanProviders` treats `minimumIndependentProviders` as a minimum total number of selected adapters, while `evaluateScanCoverage` interprets it as the minimum number of clean multi-engine providers. Those are not equivalent.
2. The evaluator counts only clean `multi_engine_malware` evidence and never checks whether Enhanced has mobile static-analysis evidence or Maximum has private-reputation and mobile static-analysis evidence.
3. The current Enhanced fixture demonstrates selecting one OPSWAT malware provider plus Ostorlab, but this selection cannot satisfy the contract's two independent malware-provider minimum.
4. The current Maximum fixture demonstrates selecting OPSWAT + VirusTotal Private + Ostorlab. That set contains only one multi-engine malware provider and therefore cannot satisfy the three-provider malware minimum.
5. The registry/selection path has a hard three-adapter cap, while the written Maximum policy can require three malware providers plus two supplementary capability providers unless a future qualified vendor contractually supplies multiple capability classes. The current initial adapter portfolio cannot meet Maximum.

### Required correction before claiming Enhanced/Maximum policy support

- Keep the product policy above unchanged; do not reduce the Standard/Enhanced/Maximum independent malware thresholds to fit the current vendors.
- Make provider selection capability-aware and explicitly count independent providers only within the `multi_engine_malware` class.
- Make the evaluator verify every policy-required capability with completed, hash-bound evidence, as well as the required independent malware count.
- Ensure contextual providers can contribute their required capability evidence but never increment the malware-provider count.
- If no qualified/approved provider set can satisfy the full policy within its cost and configured provider limits, return an explicit unsatisfied selection and `manual_review`; do not submit partial jobs and later imply policy coverage.
- Resolve the initial three-adapter cap versus Maximum's potential five adapters by either keeping Maximum unavailable until a qualified combined-capability provider exists, or submitting a separately reviewed contract amendment before expanding the cap. Do not silently change topology or the policy threshold.
- Update tests to prove the complete evidence matrix for Standard, Enhanced and Maximum, including missing capability, wrong capability class, duplicate provider identity, pending evidence, provider failure, hash mismatch, cost ceiling and provider-count boundary.

### Execution boundary

The durable dispatcher and poller currently process only `opswat-metadefender`; VirusTotal Private and Ostorlab are registered/tested adapters but are not wired into durable scheduled submission/polling. Implementing multi-provider scheduling must wait until the policy evaluator and selection defect above are fixed and contract tests prove that unqualified/disabled providers receive no artifact bytes. No real APKs, live billable scans, credentials or production changes are permitted during this correction.


## 12.11 Multi-provider Worker, signer verification and second-provider qualification — 2026-12-10

### Multi-provider orchestration implementation

The scheduled private Worker now uses one capability-aware provider plan and the existing durable scan-run/provider-job/evidence/cost tables for OPSWAT MetaDefender, VirusTotal Private and Ostorlab. The Worker does not enable any provider by configuration alone:

- Every provider requires a configured key, explicit commercial-use approval, explicit private-processing approval, a durable provider-health row with `enabled=true`, a non-open circuit breaker, a per-provider maximum file size and an integer estimated cost.
- The scan policy requires an explicit non-negative per-artifact cost ceiling and a positive monthly estimated-spend ceiling. Providers without a cost estimate are ineligible; the dispatcher sums durable provider-job estimates for the current UTC month and reserves the selected plan cost before dispatching subsequent events. Reservation and provider-job insertion are serialized under a PostgreSQL transaction-scoped advisory lock so overlapping scheduled invocations cannot independently spend the same remaining budget. Estimates remain reserved after ambiguous submission failures; this is conservative and is not a substitute for vendor-reported invoice reconciliation.
- The dispatcher calculates the complete provider set before submitting any artifact bytes. If the policy cannot be satisfied within the provider cap, health switches, file-size limits and cost ceiling, it records a suspicious/manual-review scan run and submits no provider job.
- Each selected provider receives the same immutable, SHA-256-verified APK bytes. Each provider submission has a distinct idempotency key and durable job record; provider evidence is append-only and hash-addressed.
- Scheduled polling is provider-generic, bounded, lease-protected and retry-limited. It verifies provider identity, declared capability class and artifact SHA-256 before accepting evidence. A provider job may return multiple independently typed capability evidence records, allowing a future qualified combined-capability vendor to satisfy more than one required class without changing provider identity. Provider failures open the provider circuit after repeated failures.
- VirusTotal Private remains `private_reputation` only; Ostorlab remains `mobile_static_analysis` only. Neither can increment the independent multi-engine malware count.
- Initial provider-health rows are seeded disabled. Worker vars explicitly set `APK_SCAN_ENABLED=false` in default and staging environments. Real provider activation remains an operator-controlled change after signed approvals and secret provisioning.

This implementation is an integration capability, not permission to send APKs. With the currently qualified adapter portfolio, Standard remains unsatisfied because only OPSWAT is an independent multi-engine malware provider. Enhanced and Maximum are also unavailable. The dispatcher must not submit partial jobs to simulate a passing policy.

### Second multi-engine provider market review

The following alternatives were reviewed as of 2026-12-10:

1. **QINGJIAN File Security Gateway — discovery candidate only.** Its public product and API pages describe a private/on-premises gateway, unified task API, async orchestration, evidence and manual review. Its public capability page says the current implementation includes Microsoft Defender and Huorong Enterprise adapters; other products are described as adaptable, not already delivered. It does not publicly provide a complete API schema, signed commercial engine licences, engine-level evidence schema, SLA, DPA, retention schedule or APK/DEX coverage. It may be worth a direct enterprise qualification because it could orchestrate independent AV products, but it is not yet an independently qualified provider and cannot count toward Standard.
2. **ReversingLabs Spectra Analyze / File Inspection Engine — not a multi-engine replacement.** Official documentation describes a private/on-premises static-analysis engine and REST API; optional third-party integrations are sandbox/dynamic-analysis services. This is a possible private static-analysis or threat-intelligence capability, not evidence of two independent licensed antivirus engines in one provider.
3. **VirScan.org — not approved for confidential APKs.** Its public site claims 48 engines, but public materials reviewed did not establish a confidential enterprise API, private sample retention/deletion terms, commercial use rights, DPA or per-engine commercial licensing for Globe Play.
4. **Cloudmersive Virus Scan API — not a multi-engine substitute.** Its public API describes a single service endpoint and large signature coverage, not independently attributable multi-engine verdicts.
5. **AttachmentScanner — remains discovery-only under §12.9.** Its unresolved User Content licence, metadata transfers/retention and unclear licensed engine roster remain disqualifying.

No second vendor currently satisfies the complete combination of signed commercial authorization, private-processing guarantees, independently attributable multi-engine verdicts, APK coverage and acceptable data-processing terms. Do not invent a second provider or count a contextual-analysis service as one. QINGJIAN is the next direct due-diligence contact, subject to receiving a formal API pack, engine licence schedule, DPA, data-flow/retention schedule and SLA.

### APK signer continuity and release gate

- Android's official `apksig` project supports JAR/v1 and APK Signature Schemes v2/v3, but it is a pure Java library/CLI and is not directly executable inside the current Cloudflare Worker JavaScript runtime.
- The reviewed `apk-info-parser` project advertises v1/v2/v3 certificate extraction, but its public repository has no stars, only eight commits, no published release evidence and describes extraction rather than cryptographic verification of the APK signature block. `node-apk` is older and its public documentation does not establish v2/v3 verification. Neither is accepted as a production trust anchor.
- Do not implement a home-grown APK Signing Block parser or trust a certificate extracted without verifying the APK's signed-data digests, signature algorithm, signer public-key match and v3 proof-of-rotation lineage.
- Until a reviewed verifier is integrated and its v1/v2/v3/v3.1 fixture matrix passes, the artifact remains manual-review only. A 64-character fingerprint is not proof of signature verification: the aggregate poller may mark a run clean only when structured signerVerification evidence binds the exact APK SHA-256, original quarantine object version, artifact signer fingerprint and scan-run signer fingerprint, with verifier version, supported scheme, evidence digest and valid timestamp.
- The new release-gate draft requires a manually approved artifact, clean scan run for the exact object version and SHA-256, and matching verified signer fingerprint before a Globe-hosted distribution source can become active. It also requires `app_artifacts.provenance.signerVerification` to contain `verified=true`, a verifier version, an accepted signature scheme (`v1`, `v2`, `v3` or `v3.1`) and a SHA-256 digest of the verification evidence. The database gate compares the current signer with the latest prior artifact for the same app that is both approved and clean; rejected, pending, withdrawn or revoked uploads do not establish or poison the publisher signing baseline. A changed signer is rejected unless a trusted verifier has confirmed proof-of-rotation and the verified signer lineage contains the previous fingerprint. Security regression automatically withdraws an active distribution source. Suspicious scan runs and provider jobs have dedicated manual-review indexes.
- The release-gate and provider/artifact grant SQL remains in `backend/drizzle-drafts` (0048-0050). It is not applied to shared Neon. Disposable-database rehearsal and separately approved migration execution are still required. Signer continuity compares only the latest prior artifact that is both approved and clean; rejected or pending uploads do not establish or poison the publisher signing baseline. The database gate and scan reconciliation require the same exact artifact/hash/object/fingerprint binding as the application poller.

First-party references:
- QINGJIAN API overview: https://qingjiansec.com/file-scan-api/
- QINGJIAN current engine capability: https://qingjiansec.com/en/
- ReversingLabs private processing: https://docs.reversinglabs.com/General/SecurityAndAccessControl/Privacy/
- ReversingLabs Submissions API: https://docs.reversinglabs.com/SpectraAnalyze/api-documentation/submissions/
- VirScan engine claim: https://www.virscan.org/intruduce
- Cloudmersive API: https://api.cloudmersive.com/docs/virus.asp
- Android apksig: https://android.googlesource.com/platform/tools/apksig
- Android APK Signature Scheme v2: https://source.android.com/docs/security/features/apksigning/v2
- Android APK Signature Scheme v3: https://source.android.com/docs/security/features/apksigning/v3
- apk-info-parser source: https://github.com/xiaoliang943/apk-info-parser
- node-apk source: https://github.com/xdevl/node-apk



### Signer verifier candidate source audit — 2026-12-11

The existing scanner reads each quarantine APK into a JavaScript ArrayBuffer (32 MiB hard cap) before provider submission. A local verifier must reuse that buffer without a second full copy if possible and pass the 128 MB isolate memory / 64 MiB uncompressed bundle limits with measured headroom.

- Avast apkverifier is the strongest maturity/test-corpus candidate for v1/v2/v3/v3.1 and proof-of-rotation, but LGPL-3.0 needs legal review, v4 is unsupported, and source review found a v3 max-SDK comparison typo that must be patched and regression-tested.
- apksig-go is not accepted: source review found a v2 signer-record public-key mismatch check that compares the certificate key to itself, ignored v3 lineage decode errors/current-signer binding, incomplete v4 APK Merkle-root verification, no committed APK fixture corpus for optional cross-validation, and unbounded ZIP entry allocations.
- droidsaw-apk is a BSD-3-Clause research candidate with fuzz/Kani work, but the full crate has a broad YARA-X analysis dependency stack, whole-APK memory use, RSA-only v1 verification and no demonstrated Worker Wasm build.
- Android's official apksig remains the conformance oracle, not a runtime dependency.

Next: isolated Avast Wasm POC over a bounded JS-backed ReadSeeker, official Android fixture matrix, patched max-SDK regression, malformed ZIP tests and CPU/memory/bundle measurements. This is not approval to integrate, provision or activate a Worker. Keep v4 blocked until the .idsig sidecar and APK Merkle root are verified together.


### Isolated Avast Wasm POC — 2026-12-12

An experiment-only harness is implemented at `backend/tools/apk-verifier-poc/`. It pins Avast source, applies the one-line v3 max-SDK correction only when the exact vulnerable expression occurs once, runs upstream Android apksig tests, builds Go js/wasm and smoke-tests a v3 rotation fixture from Node using a bounded JS-backed ReadSeeker. It is not imported by the backend Worker and writes no marketplace scan evidence. Cloudflare workerd, full Worker size, CPU, peak isolate memory, concurrency, malformed ZIP limits and LGPL legal approval remain open. No production integration or provider activation is authorized.


### Local workerd runtime experiment — PR #185 scope

The isolated POC now includes a local-only Wrangler/workerd fixture (PR #185 merged). It executes the verifier inside local workerd, runs two overlapping client requests for the v3 rotation fixture and verifies a generated 16 MiB v1-signed sample. Since verification is synchronous in one isolate, this is not proof of parallel CPU execution or sustained concurrency. CI will record startup, verification duration, Wasm linear memory and complete local bundle size. This does not measure total isolate memory or production Cloudflare CPU, and it is not a production Worker deployment or runtime dependency.


### Local workerd verifier results — PR #185 merged (2026-12-12)

The isolated POC now runs in Wrangler local workerd. Exact-head CI passed; two concurrent v3 rotation fixture requests and a generated 16 MiB v1-signed sample verified successfully. Observed: 20 ms Wasm startup, 159 ms large sample verification, 8 MiB Wasm linear memory, and 7,005,605-byte complete local dry-run bundle. Wasm memory excludes JS heap/request buffers, and local timings are not hosted Cloudflare CPU or total isolate-memory evidence. The next isolated test stage covers malformed/truncated APK rejection, empty and over-32-MiB request rejection, and post-failure verifier recovery. ZIP expanded-size/decompression-bomb limits, sustained load, hosted resource limits and LGPL legal review remain open. No production integration or signer-evidence activation.


### POC ZIP metadata guardrails — next verification stage

The isolated Go/Wasm wrapper adds a preflight using Go's standard `archive/zip` reader and an EOCD scan before signature verification. Provisional POC-only limits: 10,000 entries, 64 MiB declared expanded size per entry, 128 MiB declared expanded size total; encrypted and multi-disk archives are rejected. ZIP64 entry counts are checked before constructing the central-directory file list. Tests include a 10,001-entry archive and a metadata-only expanded-size over-limit fixture. These values are not approved product limits; actual compressed expansion/decompression-bomb behavior, ZIP64 edge cases, malformed parser differentials and hosted resource ceilings remain unverified. No production integration is authorized.


### ZIP metadata preflight verification — PR #189 merged

PR #189 (b71037ad06da483d672ae171239bbc2cbc6ebb16) passed all four exact-head checks. Local workerd rejected the 10,001-entry archive and the metadata-only archive declaring over 128 MiB expanded size before signature verification; valid v3/v1 fixtures and malformed/oversized request handling remained green. Provisional limits remain POC-only. Actual compressed expansion, ZIP64 edge cases, parser differential fuzzing, hosted memory/CPU and LGPL legal approval remain open.


### Compressed APK expansion evidence — PR #192 merged

PR #192 (81ca3e3e54c748047d8e3e0a48edcaa162302eac) passed all four exact-head checks. A real compressed v1 APK with 64 MiB expanded payload (68,268-byte input) verified in local workerd in 431 ms. A signed APK with two 64 MiB expanded entries was rejected by the total expanded-size ceiling before signature verification. This confirms one bounded high-compression path and the total-size rejection path; it is not a comprehensive ZIP bomb audit. ZIP64 edge cases, parser fuzzing, hosted total memory/CPU and legal approval remain open. POC limits are not product policy.


### ZIP64 compatibility evidence — PR #193 merged

PR #193 (8eb9241e1fca9d0827f87156ffcd78d9e0c07338) passed all four exact-head checks. A valid v1-signed APK using ZIP64 end records passed local workerd verification; a ZIP64 archive with 10,001 entries was rejected at the preflight stage. This validates the ZIP64 entry-count path and one valid fixture only. Malformed ZIP64 offsets, comment edge cases, differential fuzzing, hosted memory/CPU and legal approval remain open.


### Native ZIP parser tests and fuzz evidence — PR #196 merged

PR #196 (b0ca704c9ecd09303e7ea941ed7e53731827e25a) passed all four exact-head checks. Native Go tests cover classic ZIP, ZIP64, trailing data and multi-disk rejection. The 3-second fuzz smoke executed 137,694 cases and found 9 new interesting inputs without a crash. This is bounded parser robustness evidence, not exhaustive or differential fuzzing. Further differential testing, hosted resource limits and LGPL legal approval remain open.


### Independent JDK parser cross-check — PR #199 merged

PR #199 (60e782acb5542b7b3b8070316263aed1940e3aad) passed all four exact-head checks. JDK 21 ZipFile cross-checked classic ZIP, valid ZIP64, compressed expansion, expanded-size and entry-count fixtures. A parser divergence is explicitly recorded: JDK ZipFile accepts the crafted multi-disk ZIP64 archive while the Go preflight rejects it; the stricter Go behavior is retained. This does not establish Android apksig parser parity or full ZIP safety. Hosted resource limits and LGPL legal approval remain open.
