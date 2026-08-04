# Scaling and Adoption Strategy: Governed Agentic Engineering

*A memo written the way I'd bring this to peer engineering leadership and to risk/compliance for sign-off — not
implementation detail (that's `docs/architecture.md`), but the organizational case for why this pattern is
worth standardizing on, what it costs, and how I'd roll it out without creating new risk.*

## The strategic bet

Engineers at Schwab are already using AI assistants. That's not a future decision — it's the current state,
happening team by team, with whatever guardrails (or lack of them) each engineer or team happens to apply on
their own. The real choice in front of engineering leadership isn't "should we adopt agentic AI in the SDLC" —
it's whether we get ahead of it with one governed, auditable pattern, or let it stay ungoverned and inconsistent
until an incident or an audit finding forces the question.

This submission is my answer to that: not a proposal, but a working prototype of the governance layer, stress-
tested against three realistic situations (new-system delivery, a live bug fix under production constraints, and
a genuinely ambiguous stakeholder ask), with the mechanics — approval gates, retries, rollback, policy checks,
audit trail, reliability metrics — proven in 12 dedicated tests and exercised live across 59 total tests and four
recorded runs. I'd rather bring leadership a validated pattern than a slide deck.

## What "governed" actually buys us, in terms leadership already tracks

The reliability metrics this system produces on every run — success rate, retry/rollback frequency, MTTR,
end-to-end latency — aren't a new dashboard invented for this exercise. They're the same shape of numbers as the
DORA metrics (deployment frequency, change failure rate, time to restore) that most engineering orgs already
report up. That's deliberate: the goal isn't to bolt a new reporting burden onto teams, it's to make AI-assisted
delivery visible using the instrumentation leadership already trusts.

The audit trail — every gate check, every policy result, every approval, timestamped and append-only — is the
other half of the pitch. At a regulated financial institution, "an AI agent changed this" cannot be an answer
without a record of what changed, why, who approved it, and what checks it passed. This prototype makes that
record a structural property of how work gets done, not a compliance step bolted on after the fact.

## The organizational model I'd propose

**A shared orchestration platform, not per-team reinvention.** The engine in `packages/orchestrator` is
deliberately domain-agnostic — it knows nothing about URL shorteners specifically. The intent is for one small
platform team to own and harden this the way a platform team owns CI/CD, and for product teams to plug in their
own workflows (their own gates, their own policy checks, their own approval routing) rather than each team
building its own governance from scratch. Consistency comes from a shared substrate, not a shared mandate.

**Approval checkpoints map onto roles that already exist.** This isn't a new layer of bureaucracy — it's
automation of the sign-offs that should already be happening. A release gate maps to whoever currently owns
release approval for that service; a security policy check maps to what a security reviewer already looks for
in a PR. The system enforces that the sign-off happened and recorded why; it doesn't invent a new committee.

**Policy guardrails are configuration, not code review.** Security, compliance, and change-control checks are
small, named, testable functions attached to a workflow stage — the kind of thing a security or compliance
function can specify and review directly, rather than trusting that every engineer remembered to ask.

## Adoption risk, and how I'd sequence around it

The biggest risk isn't the technology — it's rolling this out as a mandate before it's earned trust. My proposed
sequence:

1. **Pilot on one team, one workflow, low blast radius.** Internal tooling or a well-contained service, not a
   customer-facing trading path. Success criteria set in advance: gate accuracy (no false blocks, no missed
   real issues), engineer sentiment (does it feel like help or friction), and time-to-release compared to the
   team's existing baseline.
2. **A hard 60/90-day checkpoint with kill criteria, not just success criteria.** If the guardrails are
   generating more noise than signal, or teams are routing around approvals rather than through them, that's a
   signal to redesign before expanding, not a reason to declare victory anyway.
3. **Expand by workflow risk tier, not by team size.** Lower-risk, internal-facing workflows first; anything
   touching customer funds or regulated data moves through this pattern last, once the platform has a track
   record, and with its own tier of stricter policy checks.
4. **Never let "the AI did it" become an answer.** At every tier, a named human owns the approval on anything
   high-impact. This system enforces that structurally (a rejected approval fails the work item before it ever
   executes) rather than relying on process discipline alone.

## What this costs, honestly

Governance has a real cost: every gate is a chance to block real work, every approval is a person's time, every
policy check is something that has to be written and maintained. This prototype's own `docs/testing-and-tradeoffs.md`
is explicit about where the current implementation is a prototype-grade shortcut, not a production one — the
security check is a shallow pattern scan, not a full SAST pipeline; storage assumptions won't hold at scale.
None of that is hidden from this evaluation, and none of it should be hidden from a rollout decision either. The
honest pitch is: pay a bounded, visible cost in review overhead to buy a large reduction in the much larger,
invisible cost of ungoverned AI-assisted changes reaching production — and prove the ratio on a pilot before
asking anyone to take it on faith.

## What I'd ask for next

Sponsorship for a scoped pilot: one team, one real (not toy) workflow, a named executive sponsor for the 60/90-day
review, and license to say no and redesign if the pilot doesn't clear its own bar. That's the same discipline
this system enforces on the agents it governs, applied to the rollout of the system itself.
