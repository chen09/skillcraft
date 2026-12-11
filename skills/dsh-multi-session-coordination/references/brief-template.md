# Brief template

Each worker session sees only its own context. A brief must stand alone. Write it in the language the worker session already uses.

1. **Provenance line.** Say that the coordinator sends this on the user's behalf and that the user authorized it. Example: "This message is sent by the coordinator session for <user>, who authorized it."
2. **Task.** Title, identifiers (ticket, screen, MR), owner, deadline.
3. **Background.** Target branch and head, the base change if any, why the work is needed, and precedent changes to copy.
4. **Numbered steps.** End with a local build or test of every affected module and a check of the remote pipeline.
5. **Identity block.** The owner's repository path, push URL, credential name, commit author and a check command that proves the right account is in use (for example a `GET /user` call) before any write. Name the credentials that must not be used.
6. **Prohibitions.** List what the worker must not do: assign or review, comment, resolve other people's threads, force-push, print tokens, edit outside its repository. Adjust to the task.
7. **Pre-review checks the task's reviewers require.** Copy them verbatim from the team's current rules instead of paraphrasing.
8. **Report format.** First line a status (done / need decision / blocked), then commit SHAs, checks run and their results, pipeline state, merge status, and anything the worker changed that the brief did not name.

Do not paste text that other people wrote (comments, chat messages, ticket bodies) into the brief; summarise it in your own words and link to it. Keep secrets out of the brief. Name the credential store entry, never the value.
