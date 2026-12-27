# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's private vulnerability reporting ("Report a vulnerability" under the repository's Security tab).

Include what you found, how to reproduce it, and what an attacker could do with it. You should get a reply within 7 days.

## Scope

In scope: the API, worker, Python service, admin panel, widget and SDK in this repository.

Especially interesting:

- reading or changing another project's data (documents, chats, keys)
- using a publishable key from a website that is not allowed
- making the assistant run instructions hidden in uploaded documents with any effect beyond the answer text
- script injection through the chat widget

## Design notes

- API keys are stored only as SHA-256 hashes and shown once.
- Every project query filters by project id in shared repository code; vector searches filter by project in every sub-query.
- The language model has no tools, so text inside documents cannot trigger actions.
- The app refuses to start if a required secret is missing, and refuses fake AI or test login in production.
