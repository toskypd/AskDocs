# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's private vulnerability reporting ("Report a vulnerability" under the repository's Security tab).

Include what you found, how to reproduce it, and what an attacker could do with it. You should get a reply within 7 days.

## Scope

In scope: the API, worker, Python service, admin panel, widget and SDK in this repository.

Especially interesting:

- reading or changing another project's data (documents, chats, keys)
- using a publishable key from a website that is not allowed
- getting answers without them counting against a project's monthly limit, or signing in without being in `ALLOWED_EMAILS`
- making the assistant run instructions hidden in uploaded documents with any effect beyond the answer text
- script injection through the chat widget

## Design notes

- API keys are stored only as SHA-256 hashes and shown once.
- Every project query filters by project id in shared repository code; vector searches filter by project in every sub-query.
- The language model has no tools, so text inside documents cannot trigger actions.
- The app refuses to start if a required secret is missing, and refuses fake AI or test login in production.
- Only emails or domains listed in `ALLOWED_EMAILS` can create an admin account or use the admin API; production refuses to start without the list. Anyone who can sign in can spend the operator's AI budget through their own projects, so keep the list to people you trust.
- Each chat request id can be answered once. Reusing the id of a request that is in progress or already answered is refused (`409 DUPLICATE_REQUEST`), so the monthly quota cannot be bypassed by replaying an id. A request that failed before any answer can be retried with the same id.
