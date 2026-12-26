# Live Testing Runbook

For human testers evaluating Quittary on real hardware. Every command
below was checked against the actual source - if something doesn't match
what you see, that's a bug; report it.

Quittary is zero-dependency Node.js ESM. There is no `npm install`
step and no build step.

## 1. Prerequisites

- **Node 22+** (`node --version` - `package.json` declares
  `"engines": { "node": ">=22" }`).
- A clone of the private repo (`git clone <repo-url>` - you need to have
  been granted access).
- A terminal in the repo root (`Quittary/`).

All commands are run **from the repo root** unless stated otherwise.
Everything also works through the unified CLI `node qtr.mjs <command>`;
the underlying scripts are shown alongside where they differ.

## 2. Seed a project

```
node qtr.mjs init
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

## 3. Prove the closed loop (disposable synthetic demo)

```
node qtr.mjs demo
# equivalent: node scripts/demo-loop.mjs
```

Runs a self-contained disposable synthetic demo in a temporary directory
(cleaned up on exit; **never reads or writes your caller project** and does not
require step 2 first):

1. Seeds a synthetic registry and demo tree with random disposable credentials
   for a distinct assigned worker and reviewer.
2. Assigns a task and runs a fixed local Node execution (`process.execPath`,
   no shell, no project input executed) that scans the installed package `src/`
   with `checkIsolation` and writes a real JSON artifact.
3. Delivers the artifact with bound execution evidence, then runs an
   independent artifact check as the distinct authenticated reviewer.
4. **Stops at `verified`** with `next: present for authority acceptance` (no
   auto-accept).

Expected output: a status view ending with `status: verified`,
`next: present for authority acceptance`, and
`isolation: 0 violations across N src files`. Re-running is always safe and
leaves the current directory untouched.

## 4. Dashboard

```
node qtr.mjs serve
# equivalent: node src/qtr-serve.mjs
```

Binds `http://127.0.0.1:4173` (localhost only, read-only GET surface;
writes go through session-gated POSTs).

**Important - you need an admin tree before you can sign in.** The
dashboard gates everything behind `state/tree.json`, and there is
CLI command that creates the tree:

```
node qtr.mjs init --admin you -p <your-password>
```

(Equivalent module API: `createTree({ adminId, adminPassword })` - pass
the password from `process.env` rather than an inline literal; the
export-time secret scanner refuses credential-shaped strings.)

Then sign in at the dashboard with your admin credentials. The admin
panel lets you add users (human or model, viewer/operator/admin), scan a
folder to discover and enroll projects, and check out projects.
`state/keys/` is never touched by any of this.

Optional: set `QUITTARY_DASH_TOKEN` to additionally require the
`x-qtr-token` request header on every request (sign-in is still required).

## 5. Test suite

```
node qtr.mjs test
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
node qtr.mjs send exports/alice --licensee alice --content
```

Produces in `exports/alice/`:
- `Quittary.qtb.json` - the signed, checksummed bundle
- `signer.pub.pem` - the sender's Ed25519 public key (share this out of
  band; it is how the receiver pins trust)

Options on `send`: `--content` embeds file payloads (each file is
secret-scanned decoded before embedding; export **refuses** on
secret-shaped content), `--delivery-pub <pem>` seals the payload to the
licensee's X25519 delivery key (the receiver mints one with
`node qtr.mjs keys` and shares only the `.pub`), `--rights a,b` (subset
of `use,work,export,redistribute`), `--ttl <ms>`.

Simpler export with no grant:

```
node qtr.mjs export exports/manual.qtb.json --content
```

A licensed copy that lacks the `redistribute` right refuses to export -
that is intended.

### Receiver: pin -> confirm -> restore

On the receiving machine (which needs only `dist/qtr-receive.mjs` and
Node 18+):

```
node dist/qtr-receive.mjs Quittary.qtb.json ./restored
# -> signature OK, then UNTRUSTED: prints the signer key_id and the exact re-run line

node dist/qtr-receive.mjs Quittary.qtb.json ./restored --pin <key_id> --pubkey signer.pub.pem
# -> verifies the pinned PEM matches the bundle signer byte-for-byte,
#    pins it, then exits: "re-run with --confirm to unpack"

node dist/qtr-receive.mjs Quittary.qtb.json ./restored --pin <key_id> --pubkey signer.pub.pem --confirm
# -> restores state + embedded files (per-file sha256 verified), writes
#    state/import-report.json, prints the RECOVERY report
```

Only re-run `--pin` after verifying `key_id` with the sender out of
band - that fingerprint check is the entire trust boundary. A pinned PEM
that doesn't match the bundle signer is refused as a possible
substitution attack. Nothing is written to `./restored` until all checks
pass.

`node qtr.mjs receive <bundle> <dir> [--pin k --pubkey f] [--confirm]`
is the same tool via the CLI.

### Receiver: audit the restored context

```
node dist/qtr-verify.mjs ./restored
# or: node qtr.mjs verify ./restored
```

10 checks - registry, resolvable next action, file manifest hashes,
foreign files, audit hash chain, event stream, ACL sanity + secret
leakage, trusted signer pin, signed scope, project description -
ending in `CONTEXT: INTACT` (exit 0) or `DEGRADED` (exit 3, failed
checks listed).

### Receiver: prove the copy can actually work

```
node qtr.mjs probe ./restored
# or, using an installed qtr binary from inside the restored folder:
cd ./restored && qtr probe .
```

Checks identity, next action, launcher load, launch manifest,
canonical root resolves to *this* machine, launch pack, current state,
resume pack - ending in `WORKABLE` or `DEGRADED`.

Run `probe` from your trusted source checkout or installed `qtr` CLI — never
execute code from an untrusted restored folder. An explicit directory argument
(`./restored`, `.`) is honored; omitting the directory defaults to the package
parent of `dist/`.

### Optional: anchor the audit chain externally

```
node qtr.mjs anchor                      # sign + record locally
node qtr.mjs anchor --publish <url>      # additionally POST to a sink
```

`publishAnchor` POSTs the signed chain-head attestation to any HTTP
endpoint you provide.

### Optional: run the licensing service (`qtr sink`)

```
node qtr.mjs sink --port 4180 --state ./sink-state --seed seed.json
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
node qtr.mjs send <outdir> --licensee <id> --content \
  --delivery-pub <x25519.pub> --holder-pub <ed25519.pub> \
  --registry http://127.0.0.1:4180 --key-pass <release pw>
node qtr-receive.mjs <bundle> <dir> --pin <kid> --pubkey <pem> \
  --delivery-key <x25519.pem> --holder-key <ed25519.pem> --confirm
```

The receiver mints its keys with `qtr keys --delivery` (x25519, seals the
payload) and `qtr keys --holder` (Ed25519, signs the seat registration).

## 7. Known limitations - expected, not bugs

- **`max_holders` is enforced only through a registry.** Grants carry
  the field; `qtr-sink` enforces it when a grant names a `registry_url`.
  Copies that never register run unattested - recorded, not bricked.
- **Licenses govern the product's cooperation, not physics.** A party
  holding plaintext cannot be physically stopped; the stack makes every
  grant serialized, attributable, and auditable instead.
- **`qtr-sink` ships no hosted default.** `qtr sink` runs locally or on
  your own host; `qtr anchor --publish` works with any HTTP endpoint you
  supply. No public attestation service is configured out of the box.
- **`qtr init --admin <id> -p <pw>` creates the tree.** Older docs that
  show a `createTree` one-liner are stale.
- **`qtr probe` without a path defaults to the package parent of `dist/`.**
  Pass an explicit directory (for example `node qtr.mjs probe ./restored` from
  a trusted source checkout, or `qtr probe .` from an installed CLI); never
  execute code from an untrusted restored folder.
- **Dashboard defaults to no API token** (localhost, single-user). Set
  `QUITTARY_DASH_TOKEN` on a shared machine.
- **Task lifecycle & CLI limits:** Tasks progress through `pending -> assigned
  -> executing -> delivered -> verified -> accepted` (plus `blocked`,
  `decision`, `failed` barriers). Direct `--completed` reporting and
  auto-acceptance are refused;
  `qtr hand-in <task> --project <id> --blocked --comment "..." -u <user> -p <pw>`
  records a barrier (omitting `--project` works only when the caller has a
  single explicitly assigned project), while observed execution
  (`startExecution`), evidence-backed delivery (`deliverTask`), independent
  verification (`verifyDelivery`), and explicit authority acceptance
  (`acceptTask`) are currently exposed through the `src/qtr-coordinator.mjs`
  module API rather than dedicated CLI subcommands. Historic `active`,
  `review`, and `completed` records remain readable without rewriting or
  inventing evidence.
- **Explicit assignment + clearance:** Non-admin project access requires
  explicit project assignment. Clearance filters content tiers and capabilities
  and never substitutes for assignment; scoped admins retain access to their
  administered projects, and owner/master retain workspace-wide access.

## 8. Filing feedback

File issues on the GitHub repository (Issues tab). For security
reports, do **not** open a public issue - see `SECURITY.md`.

Include: the command you ran, what you expected, what you got, and
`node --version`. If a bundle is involved, say whether it was exported
with `--content` and whether it carried a grant.

## Local fixture

`C:\Quittary` on SUPERCOMPUETOR is a standing *imported worker copy* (created via the ComPueTor sealed-transfer live test). It is a test fixture - the canonical root is `C:\Projects\Quittary`. Use it to exercise licensed-copy behavior (re-export refusal, disclosure ledger, `qtr-verify`/`qtr-probe` against an aged import).
