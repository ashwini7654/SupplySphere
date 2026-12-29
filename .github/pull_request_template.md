## Summary

Describe the purpose of this pull request and link any related issues.

## Domain Impact

- [ ] `/apps/web`
- [ ] `/services/api`
- [ ] `/services/planning`
- [ ] `/services/worker`
- [ ] `/packages/shared`
- [ ] `/infra`
- [ ] `/docs`

## Reviewer Verification Checklist

- [ ] **Schema & Migration Safety**: Any database schema changes are backward-compatible, include safe rollback/migration steps, and respect service schema boundaries (`procurement`, `warehouse`, `planning`, `quality`).
- [ ] **Tests & Type Checks**: All relevant unit/integration tests (`pytest`, TypeScript compilation, lint/typecheck) pass locally after the final edit.
- [ ] **No Leaked Secrets**: Verified that no `.env` files, API keys, credentials, or production tokens are included in commits or configuration files.
