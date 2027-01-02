# Reassessing older model work

## Locate the constraint

Read the original failure, workaround or decision if available. Distinguish an observed model limitation from an assumption made by the author. Never infer a model's identity or capability solely from a project's date. A project can have both kinds of model involvement.

| What changed? | Smallest informative check | Common false conclusion |
|---|---|---|
| A newer **authoring model** can reason across more code or tools | Give it the original goal, interfaces and acceptance cases. Try one independent design or isolated implementation of the hardest slice. Compare correctness, complexity, user effort and compatibility with the current path. | Cleaner code alone justifies rewriting working features. |
| A newer **runtime model** may understand a difficult input | Verify the input reaches the model. Compare baseline and candidate on the same approved inputs, downstream validator and task outcome. | A better demo or stronger coding assistant proves production quality. |
| The old process splits work into manual stages | Trace which stages repair a model error and which enforce consent, review, provenance, retention or accountability. Test combining only the former. | More reliable output makes a required approval redundant. |
| The pain is outside the model | Follow a changed control, delayed job or dropped write to its final state. Test the existing deterministic path first. | A larger model can recover information it never received. |

## Make the comparison falsifiable

1. Define success before trying a candidate. Take non-negotiable requirements from the user or specification. Label proposed thresholds as proposals. Choose a primary outcome meaningful to a user, such as minutes to an accepted draft, correct decisions per case, or recovery without lost work. Define what failure would rule out the change.
2. Select a small matched set including a normal task, a previously difficult case, and an ambiguous or fault case when relevant. Keep a fresh case out of prompt tuning when feasible. Remove private details and use authorized materials only. Keep the input, rubric, available context, and tool budget comparable.
3. Separate **model-only** effects from **workflow** effects. For model-only tests change just the model. For redesigned workflows list changed prompts, context, tools, validation and human work. A bundled improvement supports a workflow claim. It cannot isolate model capability.
4. Record baseline and candidate identifiers as reported, run date, relevant settings, test environment, and artifact references. If the old system is unavailable, grade preserved outputs under the same rubric when comparable. Label this historical comparison. Without matched evidence, report current feasibility and leave improvement unmeasured.
5. Check factual or functional correctness with an independent oracle such as a reference result, executable test or blinded human review. Check abstention on ambiguous cases, regressions, privacy and downstream side effects. Repeat variable cases when warranted. Report counts, failures and observed time or cost when available. Small samples support a pilot decision only.
6. Recommend the least disruptive option meeting all hard requirements. State what to retain, what to simplify, what to test next and how to revert. Keep human confirmation, permission and data handling rules intact unless deliberately changed by the owner.

## Example decisions

**Old coding workaround.** A batch tool requires users to paste three intermediate files. The original author could not integrate the parsers. Trace a normal file and a malformed one. Try one adapter with the same output format. If both outputs agree and invalid input remains visible, pilot removal of the copy step. Keep the independent approval before release. No runtime model is needed.

**Earlier model limitation.** An older document reader skipped low-confidence values. The candidate fills more fields but invents a number on a blurred page. If the requirement forbids invented values, retain abstention and test a narrower flow with explicit evidence for each field. A gain in average coverage does not clear this gate.

**New opportunity.** A stalled project only summarizes a long source because generating traceable actions used to be unreliable. Try one action with a source pointer and an uncertainty flag. Compare the time to verify it with the manual process. Require human acceptance before acting.

## Short reporting pattern

| Earlier decision and evidence | Current alternative | Matched test and outcome | Keep or change, residual risk | Next check and owner |
|---|---|---|---|---|
| Manual review after an ambiguous extraction | Evidence-linked draft for review | Historic output vs current replay, on the same page. Candidate omitted the source location. | Retain review. Defer unattended use. | Product owner checks whether the next draft cites every uncertain field. |

Record an unavailable test as pending with its prerequisite. Preserve cases where the older design wins.
