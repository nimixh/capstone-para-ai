# Domain Docs

This repository uses a single domain context.

## Before exploring

- Read `CONTEXT.md` at the repository root when it exists.
- Read relevant architecture decisions under `docs/adr/` when they exist.
- If these files do not exist, proceed silently. Domain-modeling creates them lazily when terminology or a durable decision is resolved.

## File structure

```text
/
|-- CONTEXT.md
|-- docs/
|   `-- adr/
`-- src/
```

## Vocabulary

Use terms as defined in `CONTEXT.md` in issue titles, specifications, code, and tests. If a needed concept is absent, reconsider whether it is project language or identify it as a domain-modeling gap.

## Architecture decisions

Surface any conflict with an existing ADR explicitly instead of silently overriding it.
