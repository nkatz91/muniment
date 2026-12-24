# Existing-project assessment: owner direction

Next-session handoff, not a revision of [QTR-001](../WORK-ORDER.md),
approval of a baseline, or authorization to run work unattended.

## The first screen

Answer these first: **What is the finished product supposed to be? Who is
it for?** Explain what that person should be able to accomplish. Show the
source for each answer. If the record is silent or contradictory, say so.
Do not silently substitute today's implementation for the intended outcome.

Then show what works, what has been accomplished, what is missing, and the
distance between the current build and that outcome. A claim, a passing test
and owner acceptance are different kinds of evidence.

## What earns trust

Assess the value of the idea separately from the viability of the build.
Be prepared to recommend continuing, changing course, starting over or
stopping. Critique even a promising idea. For each material finding, cite
the relevant file, revision, test result, user observation or external
source. Separate observation from inference. State what is unknown and
what evidence would change the recommendation. No invented confidence,
completion percentages or market demand.

## What earns a return visit

The owner wants to return to verified, usable work, not a long conversation
or a pile of changes to redo. The long-term goal is for an assistant to
finish authorized work unattended when it can. Continue independent work
within agreed scope, permissions and cost limits. Stop affected work when
blocked; group questions and access requests for the owner. Report what
was verified, what failed, what remains and which decisions need a person.
Model choice should account for rework, not just the cost of the first run.

## Power Tools Locker: the owner's intended use

Assign a specific agent and engine to each deliverable based on the skills
and complexity the work requires. A project-wide list of approved tools
does not answer which combination is right for a particular job.

First step now present in source: the intake route sheet can carry required
skills and complexity, and `qtr locker recommend <request.json>` evaluates a
local, non-secret inventory against one deliverable. The result is advisory
only: it explains the match, alternatives, missing requirements and explicit
unknowns, but does not assign work, launch an agent, check out tools or spend
money. The inventory format is owner-declared metadata; it is not yet measured
performance history. Next, record the actual pairing, verification result and
rework in the Traveler so future recommendations can be evidence-based.

### Where the owner recalls scope drifting

The owner places the turning point around the Locker discussions: who
could add tools, who could use them, and whether they could harm the
project. Those questions began to displace the original assignment problem.
This is the owner's recollection, not a verified timeline or a decision to
remove safeguards.

For the assessment, trace one deliverable end to end. Can Quittary explain
which agent and engine fit it and why? Distinguish controls that help that
work proceed safely from administrative steps that only track activity.
Flag the latter for review rather than treating them as the product goal.

### Deferred idea: shared Traveler provenance

If enterprise work resumes, the owner wants to know when a problematic
change first entered a shared Traveler. Compare revisions against the last
accepted checkpoint and trace which downstream copies inherited the change.
A per-copy watermark might help identify a distribution path; it cannot
establish who made a change, when it happened or whether it was intentional.
This is not a requirement for individual use or the next development pass.

## First exercise next session

Use Quittary itself. Draft a read-only assessment from project evidence
without this chat. Compare the intended product and audience against the
current build. Trace one accomplishment to a reproducible check and one
gap to evidence or an explicit unknown. Show the owner before saving a
baseline. The local MCP preview can assess screened documents and
propose a baseline. Only a separately preauthorized session can create the
initial record. It cannot execute the proposed work.
