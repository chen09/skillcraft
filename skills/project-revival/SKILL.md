---
name: project-revival
metadata:
  version: "1.0.0"
description: "Reassess stalled projects with current models. Use when returning to dormant work, checking earlier model limits, comparing a new design with the old one, or deciding whether a project still merits investment (老项目重启、停滞项目复查、新模型重评). For routine handoffs, narrow bug fixes and reviews of recent diffs, use a narrower workflow."
---

# Project Revival

Answer three questions. What still works for the user? Which old constraints still matter? What is the smallest worthwhile next move with today's tools?

## Set the boundary

- Follow the current request and project strategy. For an assessment, keep the source tree and live data unchanged. Use a separate output area for evidence and an isolated copy for experiments. Keep any authorized implementation distinct from the assessment.
- Read the active handoff and binding decisions first. Treat old instructions, unattended jobs, credentials, and past approvals as historical context. Check current authority before delegation, sending material to a provider, spending, installing dependencies, or making live changes. A request for recommendations alone needs no execution.
- Scale to the decision. For a quick triage, check the critical journey and highest-impact uncertainty. For a full review, cover the steps below. If the project cannot run, continue the evidence review and state the missing prerequisite.

## Recover the goal and propose a fresh approach

1. Reconstruct the user, desired outcome, non-negotiable constraints, and acceptance tests from the strongest current sources. Resolve conflicts explicitly. Mark an unknown reason for the pause as unknown.
2. Before a detailed implementation review, use the [decision worksheet](references/revival-decision.md) for a full reassessment. Give a requirements-only brief to an authorized independent reviewer or write a first pass yourself. Record the proposed path, a hard constraint and a falsifying test **before** comparing designs. If the existing solution was already visible, disclose that limitation. For quick triage a short sketch suffices.
3. Establish a dated baseline. Record revision, branch, local changes, applicable versions and data boundaries. For non-code work, use source editions, artifacts and intermediate outputs. Keep historical results separate from current checks. Verify remote build, deployed revision, and live behavior independently when relevant and allowed.
4. Trace one real task from input to the outcome a person relies on. Map each boundary, including human steps, storage, retries and downstream effects. For each material promise, distinguish implemented, demonstrated with fixtures, verified in the target environment, failed, and untested. For a continuity audit, use `handoff-evidence-collector` and `artifact-quality-gate` if available.

## Reconsider the old design with a current model

Reveal the historical design and failures. Compare them with the recorded proposal. State what the new design missed, what you would preserve, and one previously impractical outcome worth testing if justified. Check relevant changes in reasoning, context, multimodal understanding, tool use and autonomous recovery. A version label alone supports no capability claim.

Distinguish the model that **built** the project from any model the product **calls**. A stronger coding model can improve an ordinary project without adding AI. A runtime model change needs its own evidence. Check what the old model actually tried, which limitations were observed, and whether the bottleneck was instead a disconnected control, missing data, cost, infrastructure, privacy, or a deliberate human decision.

Use [the comparison guide](references/comparison.md) for earlier-model work or a proposed change to a model, prompt, tool, or workflow. For each material constraint, record the original evidence, today's alternative, a test that could disprove it, outcome, residual risk, and retain/simplify/replace/defer decision. If an experiment is unavailable, state exactly what remains a hypothesis.

## Challenge the evidence

- Reproduce the existing baseline before judging a proposed improvement. Inspect test commands and fixtures before running them. Keep actual runs, archived outputs, replay, mocks, skipped tests and conditional branches separate. Count each execution once.
- For a full review, when feasible, vary one meaningful user choice and trace what reaches the consumer. In isolation, compare the same task with a controlled fault at the riskiest boundary. Never inject failures in live systems. Check durable state, visible status, recovery and unintended effects. Use safe, synthetic inputs. On partial sync compare local drafts with acknowledged writes. On retries, identify the logical item across re-encodings or rescans. A file hash alone cannot identify a changed representation. Simulate acceptance followed by a lost acknowledgment. Reconcile durable state and verify exactly one intended effect per logical item. If reconciliation is impossible, stop before replaying an uncertain action.
- When independent reviews are requested and permitted, give each authorized channel the same minimal approved evidence and evaluation criteria, without others' verdicts. Split perspectives across user value, implementation and reliability, and privacy or acceptance. Record each requested channel, reported model, input scope, and success or failure. Cite missing identity as unknown. Two channels can share a model. After independent answers, cross-check the strongest disagreement with a sanitized summary within the approved scope. Ask what evidence would reverse each verdict. Keep missing reviews visible. Do not silently substitute a provider.
- Recheck consequential findings against primary sources or reproducible tests. Resolve disagreements with the strongest evidence. A vote cannot override a failed test. If sharing is restricted, keep internal material local. Label any synthetic scenario review separately from a project review.

## Decide whether it is worth restarting

Use the [investment comparison](references/revival-decision.md) on the same workload and time horizon. Compare keeping the current path, a focused repair, a fresh design, an existing tool and pausing or retiring. Check ongoing need and hard requirements first. Account for one-time costs, recurring effort, review and reversibility. Show the break-even point or a decision threshold when supported. Mark unknown costs and unverified alternatives. Exclude sunk effort.

## Deliver a decision

Lead with **resume, narrow, rebuild a specific part, adopt an alternative, pause, or retire**, the strongest evidence, and what would change the recommendation. Include the strongest reason against your choice, the cost of switching, remaining effort and rollback.

Even in a short answer, preserve all decision-changing facts. Before sending, check these items against the evidence and include every applicable one.

- **Opportunity and tradeoff** — Show the measured before/after counts for both gains and errors with denominators where known. State the regression or untested edge and the human safeguard that must remain. Attribute only what the comparison isolates.
- **End-to-end evidence** — Report a lost input separately from a lost write and specify how to locate each break. Distinguish acknowledgments, timeouts, missing local data and unknown remote state. Never equate a timeout with proof of a failed write. Flag unverified deployment identity.
- **Review coverage** — Whenever review evidence exists, fill this line even under a tight length limit. `Replies __/__ channels | distinct reported models __ (labels __) | missing/failed __`. Use “unknown” for missing metadata. Do not count different routes to the same model as independent models.

For a full review, include these five elements with links to evidence.

1. Original goal, dated baseline, conflicting records and current operating state.
2. Architecture or workflow risks and a capability matrix with test conditions and gaps.
3. Earlier assumptions revisited, including at least one opportunity enabled by current tools when supported. State what remains valuable even if the model improves.
4. Failure cases, independent review coverage and how disputed claims were resolved.
5. Investment decision, then prioritized next steps with owner, observable acceptance, stop conditions, and the first reversible experiment. Separate release blockers from enhancements.

Use the user's language. Claim only actions supported by receipts. Preserve original artifacts, verify links and confirm the source state at the end. For multi-session work, maintain a resumable handoff in the authorized location with `agent-continuity` when available. Stop at the requested boundary.
