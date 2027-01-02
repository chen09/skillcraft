# Deciding whether to restart

Use this worksheet when an older model shaped a project or someone must decide where to invest effort. Keep the initial proposal separate from the comparison. A small project may need only a paragraph per stage.

## 1. Freeze a proposal from requirements

Extract just the user, job, frequency, constraints, input and output examples, independent acceptance checks and budget. Preserve current restrictions and interfaces. Omit the old architecture, tools, reviewer verdicts and the suspected bottleneck. If permitted, give a fresh reviewer only this brief. Otherwise write your own first pass and disclose which implementation details you already knew. Never call an informed sketch blind.

Before revealing the implementation, record a short dated proposal covering these points.

- The smallest complete path from input to accepted result, including the human role. Define the unit being counted. A document, a line and an accepted decision may have different counts.
- One opportunity that was impractical before, if plausible. Include a simple non-model option when appropriate.
- A hard invariant, one test that could overturn the design and a rollback path.

Save this first answer unchanged in the authorized notes or conversation. With multiple reviewers, collect all first answers before sharing findings. Then reveal the original decisions, artifacts and failure evidence. Record what changed your mind, which legacy safeguard the new proposal missed and which old workaround might be removed. Look for a reusable part even if the architecture changes.

## 2. Probe differences between model generations

For each relevant ability, connect an observed failure to the smallest discriminating test. A newer model name establishes no improvement. Even a new solution to an old failure may reflect a better tool or more context. Compare the authoring tasks under matched conditions before crediting the authoring model. Include capabilities of the authoring agent, runtime model, or both. Skip irrelevant rows.

| Capability | Compare on the same task | Disconfirming evidence |
|---|---|---|
| Reasoning | Solve an interacting set of constraints, then check an unseen exception against a reference | Fluent explanation with a violated rule |
| Context | Recover details from the beginning and end of a long input with a conflicting middle revision | Stale source wins, or retrieval silently drops a page |
| Multimodal understanding | Compare legible, obscured and footnoted inputs against known values and locations | Fabricated value, missing evidence or accidental exposure |
| Tool use | Trace one typed input through a real boundary and back to the saved result in isolation | Ignored option, wrong unit, false success or unexpected side effect |
| Autonomous execution | Compare normal completion with interruption before commit and after commit before acknowledgment. Reconcile before retrying | Duplicate effects, skipped approval, failure to stop or missing recovery |

Use the [matched comparison](comparison.md) to control variables. Keep the original failure, baseline and candidate, observed gain and regression, evidence link, diagnosis, and retain/simplify/replace/defer decision together. If evidence is missing, specify the deciding experiment and mark the delta unknown. Distinguish a hypothetical capability from a demonstrated workflow gain and from an isolated model gain.

## 3. Compare the investment

Confirm a current user still needs the outcome. Compare options over the same stated horizon at the same volume and quality bar. Include an existing alternative or retirement even when the build is impressive. Record the following for each viable path in a short table.

| Option | Key question |
|---|---|
| Keep or resume | What is the actual ongoing burden of the current workflow, including manual work and delays? |
| Repair one part | Which single change removes the bottleneck while preserving verified behavior? |
| Redesign | Does the requirements-first proposal improve the accepted outcome enough to justify migration, retraining and rollback? |
| Adopt an existing tool | Is there current evidence for capability, local data handling, terms, export, switching cost and ability to leave? |
| Pause or retire | Can demand be deferred or met elsewhere? What must remain readable, restorable and owned? |

- Apply safety, privacy, correctness, compatibility and required approvals before ranking. Eliminate a failed option as proposed. Unknown gates block adoption and may justify a bounded test. An advertisement is a lead. Verify actual fit from current reliable evidence or an authorized trial.
- Compare future costs only. Include one-time migration and verification, recurring review, inference, maintenance and failure recovery. Separate hours from money unless a conversion is supplied. Do not invent demand, weights, prices or savings. Mark assumptions, unknowns and ranges. Treat a quoted ceiling as a limit, never as a spend authorization.
- Compare a challenger B with the best viable option A as well as with today's baseline. Use the same units. Write both totals before claiming a saving. A quality benefit can stand alone when time saved is unknown.
- For a fixed horizon `t`, use `total = setup + t × recurring` for each path. Net hours saved by B are `total_A − total_B`. Count only remaining setup costs. If B has higher setup and lower recurring costs, break-even is `(setup_B − setup_A) / (recurring_A − recurring_B)`. Subtract **both** setup costs. Check by substituting the result into both totals. If B has no recurring advantage, its extra setup cannot pay back. For other cost patterns compare the totals directly.
- Preserve estimates and inequalities. A lower bound on B's setup gives an earliest possible break-even at fixed rates. At equality there is no net time gain. Prefer the lower-risk reversible path in a tie absent a demonstrated quality benefit. For uncertain demand show the volume or time that reverses the decision.
- Prefer a reversible slice when evidence is weak. Choose the smallest viable option and name the condition that changes the decision. If comparing several projects, rank by unmet need, evidence, net benefit and dependencies. Distinguish urgent blockers from attractive but unproven bets.

## 4. State the decision

Lead with one action and one reason. Include the strongest counterargument, a named owner or proposed role, test, stopping rule, rollback and review trigger. For retirement, preserve the final readable export, provenance, recovery instructions and any required retention. A recommendation does not authorize purchase, deployment, deletion or migration.

**Worked example.** An editor spends 3 hours/month checking references. A verified replacement would take 1 hour/month including review and 8 hours to migrate. At constant demand, the time investment breaks even at 4 months. With only 3 months of work left it costs 2 extra hours. Keep the existing workflow for this run. Revisit if demand extends past month 4 and the replacement can export source links.

**Two competing changes.** If A costs 4 hours to set up and 5 per month while B costs at least 10 to set up and 3 per month, the earliest tie is `(10 − 4) / (5 − 3) = 3` months. Both total 19 hours then at the lower bound. B can only save time later and only if it meets the same hard requirements.
