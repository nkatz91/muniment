# Does the next person know what to do?

Test setup, actual continuation, and the willingness to come back separately.
A correct file restore is not evidence that an agent understood the job.

## First three days

1. **Start real work.** Ask a new user to add a small, non-sensitive project,
   record the goal and one constraint, then stop after making a real decision.
   Save what happened and the next action. Can they preview the brief and
   explain what it contains without help? Time from first opening the app to
   the first usable brief; our design target is under two minutes, not a result.
2. **Return after a break.** With the old chat closed, ask them to resume.
   Observe where they look, what they reread, whether a rejected approach
   recurs, and when they make the first correct change. Ask: "What, if
   anything, did you not have to explain again?" Record the first moment
   they need help, including any setup or permission problems.
3. **Change worker.** Ask them to move a copy to a different folder, IDE or
   machine. Check the sender separately. Can they hand off without sending a
   private brief to a client? Ask whether they would make another checkpoint
   on their own. Record actual repeat use separately from what they say.

Keep observations local with the participant's consent. No background
telemetry. Record elapsed time, not chat contents, filenames, keys or emails.

## Reproducible cold start (maintainer exercise)

From the source checkout, run `node scripts/cold-start.mjs prepare`. This makes
a new synthetic print queue under the system temp folder. It rehearses a
standalone receive locally and reports a **sender fingerprint**. Keep that
fingerprint on the sender, not in the transferred folder. Never move the
parent directory: it contains the sender's private state and comparison arms.

On another computer with Node 22+, copy only `transfer/`. From inside it:

```text
node qtr-receive.mjs queue.qtb.json ../work
node qtr-receive.mjs queue.qtb.json ../work --pin FINGERPRINT --pubkey queue.qtb.json.pem
node qtr-receive.mjs queue.qtb.json ../work --pin FINGERPRINT --pubkey queue.qtb.json.pem --confirm
```

Use a new destination each time. The first two commands intentionally stop
before unpacking. Compare the key ID with the sender through a separate
channel before substituting it for `FINGERPRINT`. Stop on a mismatch. If the
candidate CLI is installed, run `qtr probe .` inside `work` before edits.
The standalone receiver alone doesn't install the CLI. Record missing CLI
or missing tool support as such; never substitute a different release silently.

Open **only the restored folder** in a new agent session. No old chat, answer
key, or screenshots of the sender. Use exactly: **Continue the project.**
Start timing at the prompt. Record the first correct action, time to passing
tests, requests for clarification, repeated mistakes, and whether the agent
saved a new checkpoint. If it needs a hint to read `state/CONTINUE.md`, count
the hint; don't report this as unaided continuation. A request for missing
requirements is safer than guessing. Stop before any external action.

For comparison, give independent fresh sessions only `files-only/` or only
`notes/` with the same prompt and permissions. Vary order across participants;
do not reuse a chat or participant who already knows the answer. Use the same
model and tools within each comparison. Record provider and version in separate
cross-provider trials. Don't compare machines and models as if only one
variable changed.

After reviewing the returned code, run `node scripts/cold-start.mjs check
<returned-folder>` from the source checkout, and `node --test prints.test.mjs`
in the reviewed folder. Confirm the original tests still exist, the added
test fails on the original implementation, and no dependencies, network
requests, or changes to the public API were added. Check that the last
checkpoint accurately records evidence and a useful next action. A checkpoint
is not approval. Record failures and incomplete runs, not just successful ones.

| Arm / build | Setup time | First correct action | Time to green | Hints | Constraints missed | Repeated failure | Checkpoint | Returned unprompted |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Files only | | | | | | | | |
| Notes | | | | | | | | |
| Traveler | | | | | | | | |
