# AWS production plan

This plan describes how I would run the explorer in production on AWS. Nothing here has been deployed. The code in this
repository already has the same seams. `python -m pipeline fetch`, `build` and the validation step would each become one
step of a managed workflow, and `web/public/data/` would become the `data/` prefix of the site bucket. The hosted demo
runs the same pipeline on a weekly GitHub Actions schedule (`.github/workflows/refresh.yml`) instead.

## Summary

- **The site is static, so there is no request-time backend.** The collection is public (OpenAlex metadata is CC0),
  read-only and small (about 250 KB gzipped). Serving prebuilt files from S3 through CloudFront is the cheapest, fastest
  and most reliable option, and it leaves the smallest attack surface. All filtering happens in the browser.
- **The backend's job is to keep the data correct and current.** It fetches source metadata on a schedule, normalizes
  and validates it, publishes the result so readers never see a half-updated state, and makes it easy to roll back.
- **Publishing is all-or-nothing, and failures leave the last good data in place.** The data files are content-addressed
  and the manifest that names them is written last. A failed run publishes nothing.

## Architecture

```mermaid
flowchart TB
  subgraph Readers
    B[Browser]
  end
  subgraph Edge
    CF[CloudFront<br/>+ ACM cert, response headers policy]
  end
  subgraph Storage
    SITE[(S3 site bucket<br/>private, versioned)]
    RAW[(S3 raw bucket<br/>private, versioned)]
  end
  subgraph Refresh workflow
    EB[EventBridge Scheduler<br/>weekly] --> SF[Step Functions]
    SF --> FETCH[Lambda: fetch]
    SF --> BUILD[Lambda: build + validate]
    SF --> PUB[Lambda: publish]
  end
  GH[GitHub Actions<br/>OIDC role] -->|site code| SITE
  GH -->|collection change: start run| SF
  FETCH -->|OpenAlex API key| SM[Secrets Manager]
  FETCH --> OA[(OpenAlex API)]
  FETCH --> RAW
  BUILD --> RAW
  BUILD --> SITE
  PUB --> SITE
  PUB -->|invalidate manifest + index.html| CF
  B --> CF -->|Origin Access Control| SITE
  SF -->|failures, stale data| CW[CloudWatch alarms] --> SNS[SNS: email / Slack]
```

## Hosting

| Piece | Choice | Why |
|---|---|---|
| Origin | One S3 bucket for the site, with Block Public Access on | The bucket is never reachable directly. Only CloudFront can read it |
| CDN | CloudFront with **Origin Access Control**, so the bucket policy allows only this distribution (`AWS:SourceArn`) | TLS, caching close to readers, and one place to set headers |
| Domain/TLS | Route 53 and an ACM certificate (us-east-1) | Managed renewal |
| Headers | A CloudFront response headers policy: HSTS, `Content-Security-Policy: default-src 'self'` (the site loads nothing from third parties), `X-Content-Type-Options`, `Referrer-Policy` | Static site hardening at no cost |
| Compression | CloudFront Brotli/gzip | The publications file goes from 870 KB to about 250 KB |

**Caching** follows the way the files are named:

| Path | Cache-Control | Reason |
|---|---|---|
| `assets/*` (Vite output, hashed names) | `public, max-age=31536000, immutable` | The name changes whenever the content changes |
| `data/publications.<hash>.json`, `data/themes.<hash>.json` | `public, max-age=31536000, immutable` | Named by content hash, so a published name never points at different bytes. The browser also checks the hash after download |
| `data/manifest.json`, `index.html` | `no-cache` (revalidate every time) | These are the two small files that point at everything else |

## Storage

| Data | Where | Retention |
|---|---|---|
| Collection definition (`collection.json`) | Git | Every change is reviewed in a pull request and leaves history |
| Raw snapshots (`raw/<snapshot>/works.jsonl.gz`, `fetch.json`) | S3 **raw** bucket: versioned, SSE-S3, not reachable from CloudFront | Standard for 90 days, then Glacier Instant Retrieval. Kept, so any published build can be rebuilt and audited |
| Releases (`releases/<snapshot>/manifest.json`, `diff.json`) | S3 **site** bucket | One manifest per release, kept for rollback, plus the diff summary. The last 10 are kept; older ones expire through a lifecycle rule |
| Live data (`data/manifest.json`, `data/publications.<hash>.json`, `data/themes.<hash>.json`) | S3 **site** bucket | Data files are only ever added, never overwritten. `data/manifest.json` decides which ones are live. A monthly job deletes data files that none of the last 10 release manifests mention |

The raw data is kept separate from the site data on purpose. The fetch step only ever writes raw data, and only the
publish step can change what readers see.

## Content updates

There are three kinds of change. Each one has its own path to production:

| Change | Trigger | Path |
|---|---|---|
| **Metadata refresh**: new citations, a topic reclassified, a paper published after its preprint, a retraction | EventBridge Scheduler, weekly; also on demand | Step Functions: fetch, then build and validate, then publish (below) |
| **Collection change**: add or remove works, change the topic-row count | Pull request to `collection/collection.json` | CI runs the pipeline tests. On merge, GitHub Actions starts the same Step Functions run |
| **Site code change** | Merge to `main` | GitHub Actions runs tests, builds, uploads `assets/*` first and then `index.html` |

The **refresh workflow** has three steps:

- **Reused unchanged:** the transforms and checks (`pipeline/normalize.py`, `pipeline/validate.py`). They use only the
  Python standard library, so each Lambda is a plain zip with no layers.
- **Replaced:** only `pipeline/cli.py`'s local file reads and writes. Each Lambda handler reads its inputs from S3 or the
  execution input, and writes its outputs to S3 through `/tmp`.
- **Where the collection comes from:** the CI job that starts a run passes `collection.json` from `main` as the
  execution input, and the scheduled run reads the copy saved with the last release.

1. **Fetch** (Lambda, about 5 s): re-download the collection's members from OpenAlex using the API key in Secrets
   Manager. Write `raw/<snapshot>/works.jsonl.gz` and `fetch.json`, which records requested versus returned IDs.
2. **Build and validate** (Lambda, about 2 s): normalize, link and run every check in `pipeline/validate.py`:
   - every member was returned;
   - the counts and links are consistent;
   - the 10% shrink guard, compared against the *currently published* manifest.

   Then write the content-addressed data files to `data/`. They are new names, so they are invisible to readers until a
   manifest points at them. Write the release manifest to `releases/<snapshot>/manifest.json`, along with `diff.json`
   (records added, removed or changed, and changes in flag counts) for the notification.
3. **Publish** (Lambda): copy the release manifest to `data/manifest.json`. That single write is the switch. Then
   invalidate only `/data/manifest.json` and `/index.html` in CloudFront, record a `LastSuccessfulPublish` CloudWatch
   metric, and send the diff summary to SNS.

Readers see either the old release or the new one, never a mix:
- The data files are never overwritten. A reader still holding the previous manifest keeps getting the previous files,
  from cache or from S3.
- The new files exist before any manifest names them.
- If a file arrives damaged (for example, a truncated response in the browser cache), the browser's hash check catches
  it. The browser refetches the file past its cache once, and if the hash still doesn't match it shows a retry message
  instead of wrong numbers.

**Rollback** means copying a previous `releases/<snapshot>/manifest.json` to `data/manifest.json` and invalidating it.
The files it names are still in `data/`. Rollback is a single Step Functions execution started with an input of
`{"rollback_to": "<snapshot>"}`, and it changes no code.

**Schema changes** use expand-then-contract. First deploy a site that reads both the old and new `schema_version`, then
publish data in the new version, then remove the old reader. The site refuses data in a version it doesn't know and
asks the reader to reload, instead of rendering it wrong.

## Backend responsibilities

| Belongs in the backend | Belongs in the browser |
|---|---|
| Talking to OpenAlex: auth, retries, rate limits | Filtering, search, the heatmap counts and sorting, all computed from one array |
| Normalizing, merging duplicates, linking companions, assigning topic rows | Showing data-quality notes, freshness and provenance |
| Every correctness check that decides whether data can be published | Checking that the downloaded files match the manifest |
| Keeping raw history and releases; rollback | Showing staleness: a banner appears when the data is more than 14 days old |
| Alerting people when something goes wrong | |

**When a runtime API would become necessary:**
- **Private collections or per-user data:** add Cognito and API Gateway, and keep the data in the private bucket behind
  signed URLs or an authorizer.
- **Collections past about 20k records:** serve Parquet with DuckDB-WASM, or put a Lambda API in front of
  Athena/DynamoDB.
- **Full-text search over abstracts at scale:** OpenSearch Serverless.

None of these is needed for this collection, and adding one now would mean more things to break and secure.

## Permissions

Each role gets only the actions and resources its step needs:

| Principal | Allowed | Explicitly not |
|---|---|---|
| CloudFront (OAC) | `s3:GetObject` on the site bucket, enforced by a bucket policy condition on the distribution ARN | Anything on the raw bucket |
| Fetch Lambda role | `secretsmanager:GetSecretValue` on the one OpenAlex secret; `s3:PutObject` on `raw-bucket/raw/*` | Reading or writing the site bucket |
| Build Lambda role | `s3:GetObject` on `raw-bucket/raw/*` and `site-bucket/data/manifest.json`; `s3:ListBucket` on the site bucket limited to the `data/` prefix, so a missing manifest on the first run reads as 404 rather than 403; `s3:PutObject` on `site-bucket/data/publications.*.json`, `site-bucket/data/themes.*.json` and `site-bucket/releases/*` | Writing `data/manifest.json`, the one object that changes what readers see |
| Publish Lambda role | `s3:GetObject` on `site-bucket/releases/*`; `s3:PutObject` on `site-bucket/data/manifest.json` only; `cloudfront:CreateInvalidation` on the one distribution; `sns:Publish` on the one topic; `cloudwatch:PutMetricData`, limited by a `cloudwatch:namespace` condition to the app's namespace | Writing data files, or deleting anything |
| Every Lambda role | `logs:CreateLogStream` and `logs:PutLogEvents` on its own log group (created by infrastructure as code, not at runtime) | |
| Step Functions role | `lambda:InvokeFunction` on the three functions | Anything else |
| EventBridge Scheduler role | `states:StartExecution` on the one state machine | Anything else |
| GitHub Actions | An OIDC role trusted only for `repo:<owner>/publication-explorer:ref:refs/heads/main`, with `s3:PutObject` on `site-bucket/assets/*` and `index.html`, and `states:StartExecution` on the one state machine. No long-lived AWS keys exist anywhere | Writing `data/*` directly, since data only changes through the validated workflow |
| People | Read-only console access by default. Writes go through a break-glass role whose use is logged | |

Additional guards:
- Both buckets are versioned, so even an authorized overwrite can be undone.
- The site bucket policy requires conditional writes (`If-None-Match: *`) for `data/publications.*` and `data/themes.*`.
  A content-addressed name can then never be overwritten, even by a buggy job.
- The raw bucket denies `s3:DeleteObject` to everyone except its lifecycle rule.
- CloudTrail S3 data events record every write to `data/`.

The data is public, so confidentiality isn't the risk. Integrity is, which is why every write path is narrow and
validated.

## Failure handling

| Failure | Detection | Effect on readers | Response |
|---|---|---|---|
| OpenAlex slow, down or rate-limiting (429/5xx) | The client retries with exponential backoff (implemented in `pipeline/openalex.py`). Step Functions retries the step 3 times, then fails | None. The last good data stays live | Alarm on a failed execution. The next scheduled run usually succeeds |
| OpenAlex returns a partial or odd response | `fetch.json` records the missing IDs. Validation refuses any fetch that didn't return every member, and applies the 10% shrink guard | None. Publishing stops | Alarm. A person checks the missing IDs, then reruns with `allow_missing` (deleted or merged upstream) or `allow_shrink` (a real drop) |
| Bad data passes validation but is wrong | The `diff.json` summary in the notification; reports from readers | Wrong data is live | Roll back to the previous release with one execution. Then add a validation check that would have caught it |
| A run dies partway through | Step Functions marks the execution failed | None. New data files are unreferenced until the manifest copy, and that copy is a single write | Rerun. Every step is safe to repeat |
| Browser gets a damaged file | SHA-256 check in the browser (`web/src/data.ts`) | It refetches past the cache once. If that fails, it shows a clear message with a retry button instead of wrong counts | Retry. A persistent mismatch means a bad object in S3, so restore the previous version |
| Refresh silently stops running | CloudWatch alarm: no `LastSuccessfulPublish` in 8 days | The site shows a "data is N days old" banner after 14 days | Investigate the scheduler or the state machine |
| A record disappears upstream | Listed in `missing_ids`; the build stops until a person confirms it | None until confirmed. Afterwards, its page says "Record not found in the data fetched …" | Remove it from the collection with a pull request, or rerun with `allow_missing` |
| S3 or CloudFront regional problem | AWS Health and CloudFront 5xx alarms | Possible outage | Optional: replicate the site bucket to a second region and use a CloudFront origin group for failover. Worth it only if the site becomes critical |

## Observability

- **Step Functions execution history** is the audit trail. It shows every run, its input, which step failed and why.
- **Structured JSON logs** in CloudWatch, one line per step, with the snapshot ID, counts and duration.
- **Metrics:** counted publications, the count for each flag, fetch duration and `LastSuccessfulPublish`. A jump in
  `missing_abstract` or `unlinked_companion` is an early sign that the source changed its format.
- **Alarms go to SNS** (email or Slack): failed execution, a stale publish, and CloudFront 5xx rate.

## Environments and infrastructure as code

- **Infrastructure as code:** everything is defined in AWS CDK (TypeScript) in an `infra/` folder. That's one stack per
  environment.
- **Staging** gets its own buckets and distribution. Pull requests deploy there, and the weekly refresh runs there a day
  before production.
- **Production** changes only through merges to `main` and the scheduled workflow.

## Cost

This is an estimate for a small public site:

| Service | Monthly |
|---|---|
| S3: a few MB of storage, plus requests | < $0.10 |
| CloudFront: covered by the always-free 1 TB and 10M requests | $0 |
| Lambda + Step Functions: 4 runs of about 10 s | < $0.01 |
| Secrets Manager: 1 secret | $0.40 |
| Route 53: 1 hosted zone | $0.50 |
| CloudWatch: a few alarms and logs | about $1 |
| **Total** | **about $2/month** |

AWS WAF (managed common rules and rate limiting) would add about $6 or more a month. I would add it only if traffic or
abuse made it necessary. CloudFront and S3 already absorb normal load for a static site.
