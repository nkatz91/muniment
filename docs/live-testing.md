# Live Testing Runbook

For human testers evaluating Muniment on real hardware. Every command
below was checked against the actual source - if something doesn't match
what you see, that's a bug; report it.

Muniment is zero-dependency Node.js ESM. There is no `npm install`
step and no build step.

## 1. Prerequisites

- **Node 22+** (`node --version` - `package.json` declares
  `"engines": { "node": ">=22" }`).
- A clone of the private repo (`git clone <repo-url>` - you need to have
  been granted access).
- A terminal in the repo root (`muniment/`).

All commands are run **from the repo root** unless stated otherwise.
Everything also works through the unified CLI `node mun.mjs <command>`;
the underlying scripts are shown alongside where they differ.

## 2. Seed a project

```
node mun.mjs init
# equivalent: node scripts/init-state.mjs
```

Creates `state/registry.json` (project identity + two starter tasks)
and writes the baseline entries to `metrics/events.jsonl`.

Expected output: two lines naming the registry and metrics paths.

Notes:
- It **refuses to overwrite** an existing registry (`init-state:
  registry already exists`). To re-seed, delete `state/` first.
- `state/launcher.json`, `state/scope.json`, and the Ed25519 signing
  keys under `state/keys/` are created lazily - the launcher on first
  launch, keys on the first export/grant/anchor. A fresh seed has a
  registry and metrics, not the full state set yet.

## 3. Prove the closed loop

```
node mun.mjs demo
# equivalent: node scripts/demo-loop.mjs
```

Runs one full coordinator loop against the real tree: assign task ->
do real work (a live isolation scan of `src/`) -> report -> review ->
verdict -> print next action. Requires step 2 first (it calls
`loadProject`).

Expected output: a status view ending with `next: ...` and
`isolation: 0 violations across N src files`. Re-running is safe - a
completed loop just prints current status.

## 4. Dashboard

```
node mun.mjs serve
# equivalent: node src/mun-serve.mjs
```

Binds `http://127.0.0.1:4173` (localhost only, read-only GET surface;
writes go through session-gated POSTs).

**Important - you need an admin tree before you can sign in.** The
dashboard gates everything behind `state/tree.json`, and there is
CLI command that creates the tree:

```
node mun.mjs init --admin you -p <your-password>
```

(Equivalent module API: `createTree({ adminId, adminPassword })` - pass
the password from `process.env` rather than an inline literal; the
export-time secret scanner refuses credential-shaped strings.)

Then sign in at the dashboard with your admin credentials. The admin
panel lets you add users (human or model, viewer/operator/admin), scan a
folder to discover and enroll projects, and check out projects.
`state/keys/` is never touched by any of this.

Optional: set `MUNIMENT_DASH_TOKEN` to additionally require
`?token=` / `x-mun-token` on every request.

## 5. Test suite

```
node mun.mjs test
# equivalent: node --test tests/*.test.mjs
```

102 `node:test` cases across 16 files - all synthetic fixtures, safe to
run anywhere. Expected: all green.

## 6. Transfer workflow (the reason this product exists)

### Sender: bundle the project

The productized path is `send` - it mints a signed license grant, embeds
it in a signed bundle, writes the signer's public key, and prints the
exact receiver instructions:

```
node mun.mjs send exports/alice --licensee alice --content
```

Produces in `exports/alice/`:
- `muniment.mnb.json` - the signed, checksummed bundle
- `signer.pub.pem` - the sender's Ed25519 public key (share this out of
  band; it is how the receiver pins trust)

Options on `send`: `--content` embeds file payloads (each file is
secret-scanned decoded before embedding; export **refuses** on
secret-shaped content), `--delivery-pub <pem>` seals the payload to the
licensee's X25519 delivery key (the receiver mints one with
`node mun.mjs keys` and shares only the `.pub`), `--rights a,b` (subset
of `use,work,export,redistribute`), `--ttl <ms>`.

Simpler export with no grant:

```
node mun.mjs export exports/manual.mnb.json --content
```

A licensed copy that lacks the `redistribute` right refuses to export -
that is intended.

### Receiver: pin -> confirm -> restore

On the receiving machine (which needs only `dist/mun-receive.mjs` and
Node 18+):

```
node dist/mun-receive.mjs muniment.mnb.json ./restored
# -> signature OK, then UNTRUSTED: prints the signer key_id and the exact re-run line

node dist/mun-receive.mjs muniment.mnb.json ./restored --pin <key_id> --pubkey signer.pub.pem
# -> verifies the pinned PEM matches the bundle signer byte-for-byte,
#    pins it, then exits: "re-run with --confirm to unpack"

node dist/mun-receive.mjs muniment.mnb.json ./restored --pin <key_id> --pubkey signer.pub.pem --confirm
# -> restores state + embedded files (per-file sha256 verified), writes
#    state/import-report.json, prints the RECOVERY report
```

Only re-run `--pin` after verifying `key_id` with the sender out of
band - that fingerprint check is the entire trust boundary. A pinned PEM
that doesn't match the bundle signer is refused as a possible
substitution attack. Nothing is written to `./restored` until all checks
pass.

`node mun.mjs receive <bundle> <dir> [--pin k --pubkey f] [--confirm]`
is the same tool via the CLI.

### Receiver: audit the restored context

```
node dist/mun-verify.mjs ./restored
# or: node mun.mjs verify ./restored
```

10 checks - registry, resolvable next action, file manifest hashes,
foreign files, audit hash chain, event stream, ACL sanity + secret
leakage, trusted signer pin, signed scope, project description -
ending in `CONTEXT: INTACT` (exit 0) or `DEGRADED` (exit 3, failed
checks listed).

### Receiver: prove the copy can actually work

```
cd ./restored && node dist/mun-probe.mjs
```

8 checks - identity, next action, launcher load, launch manifest,
canonical root resolves to *this* machine, launch pack, current state,
resume pack - ending in `WORKABLE` or `DEGRADED`.

Caveat: `mun-probe.mjs` resolves the project root as the parent of its
own `dist/` directory and ignores any path argument. It must be run
*inside the restored copy*, which means the bundle needs `--content`
(or the copy otherwise carries `dist/` + `src/`). Note that
`node mun.mjs probe <dir>` forwards to *this* repo's `dist/mun-probe.mjs`
- the `<dir>` argument is ignored; it probes the repo you ran it from.

### Optional: anchor the audit chain externally

```
node mun.mjs anchor                      # sign + record locally
node mun.mjs anchor --publish <url>      # additionally POST to a sink
```

`publishAnchor` POSTs the signed chain-head attestation to any HTTP
endpoint you provide.

### Optional: run the licensing service (`mun sink`)

```
node mun.mjs sink --port 4180 --state ./sink-state --seed seed.json
```

`seed.json` registers accounts. Each account keys per role - **dev** for
audit anchors, **release** for grants - so a sink can verify both
identities separately:

```json
{"accounts": {"<project_id>": {"plan": "<plan>", "keys": {
  "dev":     "-----BEGIN PUBLIC KEY-----\n<dev pem>\n-----END PUBLIC KEY-----",
  "release": "-----BEGIN PUBLIC KEY-----\n<release pem>\n-----END PUBLIC KEY-----"
}}}}
```

A single-identity account can instead carry a flat `public_pem` used for
both roles. Plans are limit sets (`max_grants`, `max_holders_per_grant`,
`max_seats_total`; -1 = unlimited) - built-ins: `eval`, `membership`,
`deliverable`.

- `POST /anchor` - signed chain heads; monotonic (rollback refused)
- `POST /grant` - publish a signed grant; plan limits enforced
- `POST /register` - holder seats; `max_holders` enforced (receipt or 403)
- `GET /anchor/<pid>` `GET /grant/<serial>` `GET /account/<pid>` `/health`

Send a licensed copy that registers itself:

```
node mun.mjs send <outdir> --licensee <id> --content \
  --delivery-pub <x25519.pub> --holder-pub <ed25519.pub> \
  --registry http://127.0.0.1:4180 --key-pass <release pw>
node mun-receive.mjs <bundle> <dir> --pin <kid> --pubkey <pem> \
  --delivery-key <x25519.pem> --holder-key <ed25519.pem> --confirm
```

The receiver mints its keys with `mun keys --delivery` (x25519, seals the
payload) and `mun keys --holder` (Ed25519, signs the seat registration).

## 7. Known limitations - expected, not bugs

- **`max_holders` is enforced only through a registry.** Grants carry
  the field; `mun-sink` enforces it when a grant names a `registry_url`.
  Copies that never register run unattested - recorded, not bricked.
- **Licenses govern the product's cooperation, not physics.** A party
  holding plaintext cannot be physically stopped; the stack makes every
  grant serialized, attributable, and auditable instead.
- **`mun-sink` ships no hosted default.** `mun sink` runs locally or on
  your own host; `mun anchor --publish` works with any HTTP endpoint you
  supply. No public attestation service is configured out of the box.
- **`mun init --admin <id> -p <pw>` creates the tree.** Older docs that
  show a `createTree` one-liner are stale.
- **`mun probe <dir>` ignores `<dir>`** - see section 6.
- **Dashboard defaults to no API token** (localhost, single-user). Set
  `MUNIMENT_DASH_TOKEN` on a shared machine.

## 8. Filing feedback

File issues on the GitHub repository (Issues tab). For security
reports, do **not** open a public issue - see `SECURITY.md`.

Include: the command you ran, what you expected, what you got, and
`node --version`. If a bundle is involved, say whether it was exported
with `--content` and whether it carried a grant.

## Local fixture

`C:\muniment` on SUPERCOMPUETOR is a standing *imported worker copy* (created via the ComPueTor sealed-transfer live test). It is a test fixture - the canonical root is `C:\Projects\muniment`. Use it to exercise licensed-copy behavior (re-export refusal, disclosure ledger, `mun-verify`/`mun-probe` against an aged import).
