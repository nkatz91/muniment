# Admin Tree - Design Spec v1 (2026-12-21)

From Nate: the dashboard is an *admin* surface with a full suite of
controls. Requirements, translated:

## Entities

### The tree
One admin root owns a forest of projects. `state/tree.json` holds:
- `admin_id` - the head admin user
- `users` - humans and models with credentials and clearances
- `projects` - registry of known projects under this tree
- `sessions` - issued auth tokens (hashed at rest)
- `checkouts` - active project checkouts

### Users (humans AND models)
Both authenticate. A model is a user of kind `model` (e.g., a Devin
session, a Gemini checkpoint reviewer, a Codex worker).
- credentials: salted PBKDF2 password hash (humans) and/or Ed25519
  public key (models). Password hashes and private keys never leave
  the tree, never enter bundles.
- 2FA: RFC 6238 TOTP implemented today (authenticator-app codes);
  `user.two_factor` gates both session auth AND can be required again
  per-checkout via `project.require_2fa`. `kind: 'external'` is the
  reserved slot for Cloud Council or another provider later.
- clearance: `viewer < operator < admin` (tree-level)
- assigned: explicit per-project assignment list
- status: active / locked-out (hard deny, even for assigned projects)

### Invites and user management
- Admins issue single-use, expiring invite tokens (`igi_`). Clearance and
  project assignments are baked in at issue time.
- `redeemInvite` creates the user with the invitee's own password and
  applies the baked-in assignments; the token dies on use.
- `rescindInvite` kills a pending invite by token or by user id.
- `grantTier` is the explicit content-tier grant (admin only) - how a
  worker earns 'confidential' or 'restricted' visibility without
  becoming admin.

### Content tiers (IP protection)
Every file in a project's manifest carries a sensitivity tier:
`public < internal < confidential < restricted`, assigned by
`content_policy` rules (path patterns; default `internal`).
- clearance map: viewer->public, operator->internal, admin->restricted.
- 'confidential' is reachable ONLY by explicit `grantTier` - never by
  clearance alone.
- `checkout` returns a visibility manifest: the exact paths the worker
  may see, plus the count of what was withheld. AI workers are served
  only allowed paths by the coordinator/launcher; humans are bounded
  by what the control plane releases into packs and bundles.
- `checkin` verifies the file manifest and audits drift (changed /
  missing / unexpected) - mangled-in-translation is detected, not
  trusted.

### Two gates
1. **Tree gate**: no session, no tree. Users and models authenticate to
   get any token at all.
2. **Project gate**: a tree session does NOT imply project access.
   Project access requires assignment OR clearance >= the project's
   `required_clearance`, and never for locked-out users.

### Projects (tree records)
Each project under the tree carries:
- project_id, canonical_root, required_clearance, assigned_users[]
- description_ref - a full project description document
  (`docs/project-<id>.md` in the project, opened with the project)
- files_manifest - known files with sha256 + size + kind; the tree
  knows what belongs to each project
- locker_tools - the power tools the project may use, declared by name
  and capability ONLY (secret values live in the locker, never here)
- state - available / checked-out (by whom, since when)

### Checkouts
The core verb. `checkout(session, project_id)`:
1. verify session (tree gate)
2. verify assignment or clearance (project gate)
3. mark project checked-out; issue a scoped token
   {user, project, issued_at, expires} recorded in tree + audit chain
4. return a launch pack (reuse the context-launcher pack)

`checkin(token)` returns the project to available. A checked-out
project refuses a second checkout (first-come lock; admin can force).

### Power tools locker (interface v1)
Projects declare the tools they need BY NAME: {tool_id, capability,
required}. The locker is the future secrets store: two-factor unlock,
per-project permissions, revocation, audit. v1 stores declarations only -
no secret material anywhere in the tree.

### Continuity saver (the kill shot)
A project on a tree can be **completely removed from one computer,
dropped into another, and reopened without losing a drop of integrity**:
- bundle = registry + events + launcher + audit + scope + files_manifest
  (per-file sha256) + project description + ACL (user ids + roles only -
  NEVER password hashes, private keys, or session material)
- import verifies signature + checksums + audit chain + file hashes,
  remaps canonical_root to the new location, and reports per-file
  integrity
- the removed original is what it is - a delete; the bundle carries
  everything needed to resume

## Gates added

- G10: tree + users + auth (two gates)
- G11: project ACL + checkout + file inventory + locker declarations
- G12: continuity saver v2 (bundle covers files + description + ACL)
- G13: admin dashboard - authenticated write surface for all of it
