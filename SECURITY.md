# Security Policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 0.1.x   | Yes       |

Muniment is pre-1.0. Only the latest 0.1.x line receives fixes; older
commits are not patched.

## Reporting a vulnerability

Please do **not** open a public issue for security reports.

Report privately via either:

- a **private GitHub security advisory** on this repository
  (Security tab -> "Report a vulnerability"), or
- a **direct message to @nkatz91** on GitHub.

Include reproduction steps, the affected command or module, and the
impact you believe is possible. You will get an acknowledgement within a
few days; if confirmed, a fix lands before any public disclosure.

## What counts as a vulnerability

- **Signature bypass** - accepting a bundle, grant, scope manifest, or
  anchor attestation whose Ed25519 signature does not verify, or forging
  a signature the verifier accepts.
- **Secret leakage into bundles** - private keys, password hashes,
  session tokens, or credential-shaped content reaching an exported
  `.mnb.json` bundle, the event stream, or the audit log despite the
  export-time secret scan.
- **Path traversal outside `canonical_root`** - a bundle or API input
  that causes files to be read or written outside the declared project
  root (e.g., via `../`, absolute paths, or symlink escapes in embedded
  `contents` paths).
- **Audit-chain forgery** - modifying, truncating, or re-extending
  `state/audit.jsonl` in a way that `verifyAudit` / `mun-verify` fails to
  detect, or forging `prev_hash`/`hash` linkage.
- **Trust-pinning bypass** - getting `mun-receive` / `importBundle` to
  unpack a bundle without a signer key pinned in
  `state/trusted-keys.json` and explicit `--confirm`.
- **Sealed-payload decryption** - recovering sealed `contents` without
  the licensee's X25519 delivery private key.

## What does not count

- **Social engineering** - tricking a human into confirming an untrusted
  signer fingerprint, sharing a key, or `--confirm`ing a bundle they
  should not. Out-of-band verification of the `key_id` fingerprint is a
  human responsibility by design.
- **Compromise of a licensee's own private key** - if a licensee hands
  over or loses their Ed25519/X25519 private key, that is endpoint
  compromise, not a product flaw. The licensing stack governs the
  product's cooperation; it cannot physically protect a party that
  holds plaintext or keys.
- Attacks requiring the attacker to already control the operator's
  machine or filesystem (the threat model assumes a mostly-honest host;
  anchoring exists for the dishonest-operator case).
- Denial of service against the localhost-only dashboard, or issues
  that require `MUNIMENT_DASH_TOKEN` to be unset on a deliberately shared
  machine.

## Known accepted risks

- **Signing keys may be plaintext at rest** (`state/keys/*.ed25519.pem`,
  mode 0600) until the operator runs `mun keys --encrypt --key-pass <pw>`
  and `mun keys --release --key-pass <pw>`. Armor exists: scrypt-derived
  AES-256-GCM envelopes (`mun ENCRYPTED PRIVATE KEY`), unlocked via
  `--key-pass` or `MUNIMENT_KEY_PASSPHRASE`; locked keys fail loudly for
  grant/send/anchor and degrade routine audit signing to unsigned
  entries. A release key (`<pid>.release`) separates the licensor
  identity (bundles + grants) from the everyday dev key (audit). Until
  the ceremony is run, the plaintext paths stay allowlisted in
  `.gitleaksignore` - and the passphrase itself is out of scope for
  filesystem attackers.
- **`max_holders` is enforced only through the holder registry**
  (`dist/mun-sink.mjs`). When a grant names a `registry_url`, receiving
  copies register against it and over-cap registrations are refused a
  seat receipt - the copy still runs, it just runs *unattested* and
  attributable. A copy that never contacts the registry is likewise
  unattested. This is cooperative enforcement by design: the registry
  records who holds a seat, it does not brick. The sink verifies each
  role's signature against per-role seeded keys (`keys.dev` for anchors,
  `keys.release` for grants); registration is accepted only for grants
  that bind a `holder_pubkey`, so seats cannot be claimed by a
  self-asserted key.
- **Signed bundle payload covers `signer` + `project_id`** - the dev-key
  attestation (`signer.dev_key`) travels *inside* the signature, so a
  transit attacker cannot swap or strip it. Bundles signed before this
  change fail verification by design: a compat fallback would re-open
  the strip attack. Re-export if needed.
- **No freshness/anti-rollback on bundles** - a legitimately signed older
  bundle replays cleanly. `exported_at` is signed and logged for audit.
- **Imported copies append unsigned audit entries** - they hold no
  private key by design; verifiers report unsigned counts rather than
  treating them as authentic.
