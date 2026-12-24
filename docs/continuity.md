# Continuing a project on a new machine

The project owns its context. A new agent, on a new machine, in a new IDE,
with no chat history, should be able to read one file and continue.

## What is kept

| File | Content |
|---|---|
| `state/continuity.json` | Your objective and constraints, plus append-only checkpoints |
| `state/CONTINUE.md` | The brief rendered from it, rewritten on every save |

Only what you (or your agent) record is kept. Quittary does not read chat
transcripts. [Optional editor hooks](agent-hooks.md), off unless you add them,
can point a new session at the brief and keep the last reply as an unapproved
local draft; they depend on the editor supporting those events and never make a
checkpoint by themselves. A generated `AGENTS.md` in a restored copy points
agents at the brief; if your tool ignores that file, tell it to read
`state/CONTINUE.md`.

## CLI walkthrough

```powershell
# old machine, in the project folder
qtr init
qtr intent --objective "Ship the invoice parser" --constraints "Node only; no paid APIs; never commit customer files"

qtr checkpoint --summary "Regex prototype parses flat invoices" --next "Handle nested line items" `
  --decision "Parse with regex" --reason "Fastest way to a first result"

qtr checkpoint --summary "Nested items break the regex; 3 tests fail" --next "Write a tokenizer for line items" `
  --failed "Regex cannot track nesting" --evidence "npm test: 3 failing in parser.test.js" `
  --blocker "No nested sample from the client yet"

qtr checkpoint --summary "Tokenizer passes all tests" --next "Add the client's nested sample to the tests" `
  --decision "Use a tokenizer" --reason "Handles nesting" --supersedes 1 --blocker

qtr travel parser.qtb.json        # writes parser.qtb.json and parser.qtb.json.pem
```

A bare `--blocker` clears the blocker; leaving the flag out keeps it.
`qtr intent` again revises the objective and keeps the earlier one in history.
`qtr checkin <token> --note "..."` records a check-in note that the brief shows.

```powershell
# new machine, with Node 22+ and Quittary installed
qtr receive parser.qtb.json C:\work\parser
#   -> UNTRUSTED. Compare the key_id with the one `qtr travel` printed
qtr receive parser.qtb.json C:\work\parser --pin <key_id> --pubkey parser.qtb.json.pem
qtr receive parser.qtb.json C:\work\parser --pin <key_id> --pubkey parser.qtb.json.pem --confirm
cd C:\work\parser
qtr probe .                       # WORKABLE, or what is missing
qtr resume                        # the brief a new agent starts from
qtr checkpoint --summary "Resumed on the new machine" --next "Add fuzz tests"
```

The destination must be new or empty. `qtr probe` compares the folder with the
transferred file list, so it is a check of the restore, before you edit files.

## Dashboard

- **Projects → open a project → Continue this project**: next action, brief,
  objective, checkpoints and **Create working traveler**. The owner or a master
  sees it; other users never receive the working memory.
- **Travelers → Open a traveler**: choose the `.qtb.json` and the signer
  `.pem`, compare the fingerprint, then import.

## Encrypt for transfer (optional)

A working traveler is signed but readable. To encrypt the whole file, set
`QUITTARY_TRAVEL_PASSPHRASE` (12 characters or more) and add `--encrypt`; on the
other machine set the same variable before `qtr receive`. The dashboard offers
**Encrypt for transfer** and a passphrase field on import. Share the passphrase
separately from the file; it cannot be recovered. This is not your signing-key
passphrase (`--key-pass`).

## Plan

All of this is free for one person's own projects, commercial work included.
Licensed client deliveries and portfolio reporting are Pro features.

## Read project with an agent (intake)

For a new folder or an existing project, with or without a brief. It is optional and read-only: the result is
a draft, never a saved objective, scope, assignment or approval.

1. Dashboard, as owner or master: **Add project** (enter the folder) or a project
   page, then **Read project with an agent**.
2. **Preview sources** and read the full text that would be sent.
3. **Copy for my agent** and paste its answer into **Review draft**, or use
   **Ask local model**.
4. Read the draft. Download it, or **Use objective** to fill an empty field that
   you then save yourself.

From a terminal:

```powershell
qtr plan intake <folder>                        # print the instructions and excerpts
qtr plan intake <folder> --reply answer.json    # check an agent's answer
qtr plan intake <folder> --ask-local            # ask the configured local model
```

**What is read:** `state/CONTINUE.md`, `DECISIONS.md`, `CHARTER.md`,
`README.md`, `AGENTS.md`, `SPEC.md`, `package.json` (name, version,
description and script names) and Markdown files directly in `docs/`. At most
12 files, the first 2400 characters of each, 24000 in total, plus an excerpt you
paste. No code is read or run, so the draft knows only what these say; long or
older decisions may be cut off.

The CLI reads only the folder you name and does not consult the dashboard
roster. Check the preview before sharing, especially if `docs/` is a separate
project.

**Privacy:** links, files over 128 KiB, sensitive-looking names and files the
secret scanner flags are left out. Screening is best effort: read the preview.
Nothing is sent until you act. A local model needs `QUITTARY_PLAN_BACKEND`
(a `127.0.0.1`, `[::1]` or `localhost` address) and `QUITTARY_PLAN_MODEL`; that
service may itself forward data. Nothing is deployed or executed.

## Context only

For projects with large files, or files you move another way (git, a drive):

```powershell
qtr travel parser.qtb.json --context-only
```

The traveler carries the memory, task status and a list of file hashes, with no
file contents or project documents. After importing, restore the matching files
yourself, then run `qtr probe .`: once every file matches, it completes the
restore. Until then it is not WORKABLE and a full `qtr travel` is refused.

## Privacy and limits

- A working traveler is **private**. It is signed, so changes are detected, but
  unless you use `--encrypt` it is **not encrypted**: anyone holding the file
  can read it.
- Client deliveries (`send`, `export`, dashboard client delivery) never include
  working memory or check-in notes.
- A full traveler refuses to build if a file is over 256 KiB (10 MiB total) or if
  the secret scanner flags anything. There is no override; use context only for
  size, and remove the secret otherwise.
- Never travels as a file (selected records such as memory, events and task
  status travel in their own sections): `state/`, `.git`, `node_modules`, `.env*`, key files, symlinks,
  earlier `.qtb.json` and `.qtbck` files. Other enrolled projects nested inside
  the folder are left out.
- A signed scope manifest is copied unchanged, so paths inside it still name the
  old machine. Paths you typed into checkpoints are not rewritten.
