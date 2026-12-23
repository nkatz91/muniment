# Release checklist: 0.2.0

Verify public checks after publishing. Keep paid checkout disabled until the separate billing checks pass.

## Billing (sandbox first)

- [ ] Sandbox notification destination points at the staging webhook, with
  transaction.completed and subscription created, trialing, activated, updated,
  resumed, paused, past_due and canceled.
- [ ] Pro monthly and annual prices limit quantity to exactly 1 in Paddle. The
  worker sends quantity 1 but cannot enforce the catalog.
- [ ] Checkout stays off (`PRO_CHECKOUT` unset) until the line above is done.
- [ ] Staging sets `PADDLE_ENV=sandbox`, a `test_` `PADDLE_CLIENT_TOKEN`, the
  sandbox `PADDLE_WEBHOOK_SECRET` and `PRO_CHECKOUT=enabled`. Production uses
  `production` and a `live_` token. No token is committed.
- [ ] A sandbox purchase reaches /success, activates in the dashboard, renews and
  cancels as expected. A wrong cart shows "needs a person".
- [ ] Workers KV is not atomic: concurrent events for one subscription can race.
  This race blocks paid launch: serialize per subscription first.
- [ ] Checkout stays disabled until every billing line above is done.

## Package and site

- [ ] Full test suite passes.
- [ ] The publish workflow packs, checks the tarball with
  `scripts/check-release.mjs` and publishes that same tarball.
- [ ] Both installers are reviewed and run on clean Windows, macOS and Linux,
  after 0.2.0 is on npm. They refuse older versions.
- [ ] Deploy the site and worker to staging, then production.
- [ ] The site uses same-origin assets and /api calls, so checkout and order
  lookup must work on every mapped domain (.com and .dev).
- [ ] Verify both existing domains serve the deployed Worker, including /travelers and installer downloads. No DNS migration is assumed.
- [ ] Terms, privacy and refund revisions are approved and given an effective date.
- [ ] After publishing: `node scripts/check-release.mjs --public`.
