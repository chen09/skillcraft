# Compacting sessions over RPC

Endpoint: `commands/execute` with args `{"agentId":"<session id>","line":"/compact","submittedAttachments":[]}`. The args are not wrapped in `request`. `/compact` takes no argument, and `session/compact` does not exist. `node scripts/dsh-rpc.mjs compact <id>` does this and refuses a running session.

Result text:
- `Compacted 526 history items (~211771 tokens).`
- Harmless: `No compactable history yet.` and `Compaction could not produce a useful summary.`

Measured on one Windows machine with sessions of 200–700k tokens:
- A session with real history took 10–35 s. Old or never-loaded sessions took more than 60 s and some hung. Use a per-call timeout of at least 100 s.
- Run at most two compactions in parallel. Four in parallel produced batches of timeouts. Eleven timeouts in a row happened once; the cause was not established (stuck sessions and throttling both fit), so treat it as a hypothesis and stop retrying.
- A single agent tool call may be capped (DSH `run_code`: 600000 ms). Stop starting new calls after about 470 s and append each result to a log file as it arrives.
- A compacted session shrank by roughly half (729,892 to about 374,802 tokens in one case). A session with one history item cannot shrink.
- Compaction drops old detail. If a session must keep exact earlier text, write a handoff first.
