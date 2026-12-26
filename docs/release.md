# Release checklist: 0.3.4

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
  after the target version is on npm. They refuse older versions.
- [ ] Keep public downloads on the previous release until GitHub and npm confirm the new version. Verify the exact tarball in a populated previous-version workspace: sign in, check project IDs, permissions, latest checkpoint and file baseline, then reopen with the previous launcher. Test `serve --existing` from a wrong folder (no initialization). Check the dashboard upgrade guide without approving any file changes. Never send synthetic waves to .app.
- [ ] Deploy the site and worker to staging, then production.
- [ ] Use localhost first. For our own browsing, automation, screenshots and
  release checks use `https://quittary.io` only, including `/travelers` and
  `/mcp`. It shares the production Worker: it is not private or a sandbox.
  Do not exercise real billing, uploads or licensing as part of this check.
- [ ] Use the Cloudflare control plane to check public hostname mappings and
  build status. The `.io` check does not certify DNS, TLS or redirects on
  other hosts. Keep `.com` as the product canonical, `.app` for public app
  links and `.dev/mcp` for MCP setup. Preserve existing `.dev` API URLs.
- [ ] Exclude `.io` and `www.quittary.io` from public traffic reporting. Count
  visits to `/mcp` as setup interest only. Neither a visit nor an npm download
  confirms a tool call. Keep voluntary reports separate from request counts.
- [ ] Terms, privacy and refund revisions are approved and given an effective date.
- [ ] From the matching release checkout after deploying its site: `node scripts/check-release.mjs --public` (website checks on .io only, plus npm metadata).

## Announce each win

- [ ] Confirm the release on GitHub and npm before announcing it. Use the later publication timestamp in UTC for `data-shipped`. Keep previews, pending reviews and plans separate.
- [ ] Update the homepage launch strip, put the new result first in `#shipped` and keep the previous milestone below it. Include one concrete example, a way to try it and a link to the matching release. Retain the full history on GitHub.
- [ ] Update the default-branch README callout, shipped list and quickstart versions. Link to the tagged guide if the default branch differs. Check the site on a phone and desktop, including the timeless fallback without JavaScript.

## Accessibility release review

- [ ] Record build, date, reviewer, browser/OS, zoom and assistive technology in a Quittary checkpoint. Use synthetic data, never credentials or private project files.
- [ ] Run the accessibility smoke checks and an automated WCAG scan (axe-core or equivalent) on public and signed-in pages. Review findings manually.
- [ ] Without a mouse, install, sign in, recover access, open a project, save a checkpoint and review, cancel and complete a Traveler import. Check focus, labels, errors, status announcements, paste and time limits with NVDA or Narrator. Verify non-biometric alternatives.
- [ ] Check 320 CSS px reflow, 200% text, contrast (4.5:1 normal text, 3:1 large text and essential controls), forced colors, reduced motion and alternatives to dragging/hover. Include the native Windows launcher and dialogs.
- [ ] Invite independent testing by people who use assistive technology. Record barriers, affected task, severity, owner, fix, retest evidence and remaining limitations. Treat blocked essential tasks as release blockers; update the public statement after review. Do not claim certification.
- [ ] Before commercial distribution, ask counsel and the insurer about applicable requirements and accessibility-claim coverage. This is not a substitute for testing.

## Source preview

For a source preview, use Node 22+ in a disposable empty folder. Run `node "<absolute path to qtr.mjs>" init` there, then `node "<absolute path to qtr.mjs>" serve --open`. Use a throwaway username and a unique test password. Skip the optional terminal enrollment to test the Security page. These development features are not in the unsigned Windows preview.

## Count waves, not people

Use the `quittary.app` zone's GraphQL analytics. Set `from` inclusive and
`until` exclusive in UTC, one day per query. Treat missing permissions,
an incomplete date range or a GraphQL error as **unknown**, not zero.

The example is for MCP resumes only. For each other event, use its exact documented path separately. Never sum these as users or retention. Check the packaged consent flow with mocked requests only.

```graphql
query Waves($zone: string, $from: Time, $until: Time) {
  viewer {
    zones(filter: {zoneTag: $zone}) {
      httpRequestsAdaptiveGroups(limit: 1, filter: {
        datetime_geq: $from, datetime_lt: $until, requestSource: "eyeball",
        clientRequestHTTPHost: "quittary.app", clientRequestHTTPMethodName: "POST",
        clientRequestPath: "/api/analytics/v1/mcp-resume", edgeResponseStatus: 204
      }) {
        count
        avg { sampleInterval }
      }
    }
  }
}
```

Report the returned count as accepted requests, potentially sampled. Do not
multiply by the sample interval. Low-volume events can be missed. These
are unauthenticated signals: someone can repeat opt-in or imitate the request.
Never equate them with independent users, installations or verified outcomes.
