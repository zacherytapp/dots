---
name: secure-and-harden
description: Hardens code that handles untrusted input, authentication, secrets, personal data, dependencies or LLM output. Use when building or auditing input handlers, login and session flows, file uploads, webhooks, server-side fetches, destructive file operations, third-party integrations or dependency changes.
---

# Secure and harden

Treat every external input as hostile, every secret as compromised once it leaks, and every authorization check as mandatory.

## 1. Threat model first

Spend five minutes as the attacker before adding controls.

1. Map the trust boundaries: HTTP requests, uploads, webhooks, third-party APIs, queues, LLM output, and local values another party wrote (process arguments, environment, filenames, job payloads). Trust follows who wrote a value, not the channel that delivered it.
2. Name the assets: credentials, personal data, payment data, admin actions, money movement.
3. At each boundary ask: can someone impersonate, tamper, deny an action later, read what they shouldn't, overwhelm it, or gain privileges?
4. Write one abuse case per feature and make it the first test.

If you can't name a feature's trust boundaries, stop and find them.

## 2. Ask the user first

Get approval before you change authentication or authorization logic, store a new category of sensitive data, add an external integration or upload handler, change CORS or rate limits, or grant elevated permissions.

## 3. Apply the controls

- **Input**: validate at the boundary against a schema (allowlisted shape, lengths, enums, formats) and use only the parsed value downstream. Client-side validation is not a boundary.
- **Injection**: parameterize every query. Never build SQL, NoSQL, shell commands or `eval` input from strings an outsider influences.
- **Output**: keep the framework's auto-escaping on. If raw HTML is unavoidable, run an allowlist sanitizer first.
- **Access control**: on every request, check that the authenticated user may act on that specific resource, not only that they are logged in.
- **Passwords and sessions**: hash with argon2, scrypt or bcrypt (12+ rounds). Session cookies are `httpOnly`, `secure`, `sameSite` lax or strict, with a bounded lifetime. No auth tokens in `localStorage`.
- **Responses**: set security headers (CSP from `default-src 'self'`, HSTS, `X-Content-Type-Options`). CORS takes an explicit origin list, never `*` with credentials. Strip sensitive fields; send generic errors and keep stack traces in server logs.
- **Uploads**: allowlist MIME types, cap size, and check magic bytes when the type matters. The extension proves nothing.
- **Server-side fetches**: for any URL a user influences, allowlist scheme and host, resolve all DNS records, reject loopback, link-local, private and reserved addresses (IPv4 and IPv6), and forbid redirects. Pin the resolved IP on high-risk surfaces.
- **Destructive paths**: before a delete, move or overwrite, resolve symlinks, then require that the target sits at least one level below an allowlisted root and that you read evidence of ownership first. On refusal, log the target and stop; never fall back to a broader path.
- **Rate limits**: limit the API generally and auth endpoints strictly (about 10 attempts per 15 minutes), backed by a shared store once more than one instance serves traffic.
- **Secrets**: read them from the environment, gitignore real `.env*` files and key material, and never log them. A secret that reached a remote is compromised: rotate it, then purge history.
- **Dependencies**: install with scripts disabled until you have read them, and approve the minimum. Run the package manager's audit against the committed lockfile before release and triage by reachability. Never force-fix automatically. Audits miss new malicious and typosquatted packages, so review each new dependency's ownership, age and lockfile diff.
- **Personal data**: collect only for a stated purpose, classify each field, set a retention limit, and make deletion and export work across backups, caches and analytics copies. Keep it out of telemetry, and send it to a vendor only with consent.
- **LLM features**: model output is untrusted input, so validate it against a schema before it reaches a query, shell, DOM or file path. The system prompt is not a security boundary: enforce permissions in code, validate tool arguments, confirm destructive actions, and keep secrets and other tenants' data out of the context. Cap tokens, request rate and recursion depth.

## 4. Verify

- [ ] The abuse cases from step 1 are tests, and they fail closed.
- [ ] No secret appears in the diff, the logs or git history.
- [ ] Every protected endpoint rejects an unauthenticated caller and a caller who doesn't own the resource.
- [ ] Malformed, oversized and hostile input is rejected at the boundary.
- [ ] Error responses expose no internals; security headers are present.
- [ ] The audit shows no unmitigated reachable critical or high finding, and every deferral has a reason and a review date.
