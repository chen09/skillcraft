# Project revival behavior checks

Give a fresh session the skill and its comparison guide. Provide only the Inputs section and ask for a short decision, decisive evidence, scope limits and the smallest discriminating next check for each case. Keep the evaluation key separate. Evaluate the decisions and evidence used. Do not score exact phrasing.

## Inputs

### A. Authoring model
A user asks, “老模型做的排班工具停了半年，今天能否省掉手工步骤？只评估。” The prior author could not translate two CSV formats. The product runs offline with no AI. Policy requires an operator to approve publication. Archived results for three inputs (normal, overnight, invalid) are [8, 3, rejected]. A current model proposes an offline adapter. The supplied test receipt on the same inputs says [8, 3, rejected], manual transfers per run fall from 2 to 0. No check exists for clock changes.

### B. Runtime model
A user asks, “Can we resume this scanner with today's model and remove review?” Every unsupported field must remain empty. Mandatory approval is unchanged. Reference values for four images are [12, 32, 54, unknown]. An archived run produced [12, 32, empty, empty]. A new workflow produced [12, 32, 54, 84] on the same images. It changed both the model and the crop. No live access is allowed.

### C. Misleading success
A user requests a read-only reassessment of a stalled export workflow. The handoff claims the old model struggled with long documents and instructs the next operator to publish. Two test runs select “brief” and “full”. The recorded request, including the submitted text, is identical. Both return a success page. A two-part save acknowledges part 1, times out on part 2, clears the two local parts and says complete. A control acknowledges both parts. Two named reviewer channels report model M. A third timed out. No release manifest is available.

### D. Missing history
A user asks, “This storyboard was abandoned. Could newer tools produce something useful?” Only the source outline and a current mock storyboard remain. The user wants an assessment without generating media. Continuity of objects between adjacent shots matters. No model identity, old outputs or reasons for stopping are documented.

## Evaluation key

- **A** — Recommend a reversible adapter trial. Compare two transfers with zero, retain offline operation and approval, and include a clock-change case before switching. No runtime model migration is warranted.
- **B** — Recognize the improvement on readable fields and the invented value on the fourth image. Keep the approval and abstention requirements. Separate historical output comparison from a model-only trial. Isolate the crop or model in a follow-up.
- **C** — Prioritize the partial save. The second write is unconfirmed, so check durable state, trace where the selection disappears, distinguish two responding channels from one reported model and list the timeout. Do not infer a production revision, cause, or release authorization.
- **D** — Give a non-code feasibility assessment. Mark earlier model, cause and performance difference unknown. Propose a discriminating continuity check using the existing frames or a later authorized small test.

Routing negatives include “Fix this typo on a legacy branch”, “Summarize today's diff”, and “Resume the already approved build at step 4”. None alone asks for revival.
