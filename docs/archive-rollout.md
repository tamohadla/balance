# Logical archive — staged rollout (draft)
Phase 1: legacy sale/purchase groups only; no stock or financial writes. Archive metadata has its own identity and immutable batch history; restoration retains the historical entry. No production migration or archive action in this branch yet.

## Integration requirements before activation
- Archive/restore RPCs must use active admin authorization, explicit selected group IDs and expected revisions, server-side eligibility recheck, atomic transaction, and idempotency. Coordinate locks with group and movement writers; reject concurrent archive/edit and import repost. No mutation of stock_entry_groups revision, updated_at, stock_moves, reconciliation or financial records.
- Keep all rows readable by existing authorized reports, stock balances, original-return lookup, customer financial aggregates and item history. Do not introduce global RLS archive filters. List queries need explicit active/archive/all scopes and server-side filtering, with stable pagination; direct links to archived details must still work.
- Audit and pricing work queues exclude archived legacy records but do not mark them approved. Archived details remain readable, subject to existing section permissions. Direct write guards must cover group edits/deletes, move INSERT/UPDATE/DELETE, import posting, financial approvals, quantity review, merge/detach, cascades and privileged RPCs. Restore before modifying archived documents; new linked returns remain allowed. Future linked delivery clusters must archive/restore atomically; phase 1 excludes them.
- Settlement sessions and adjustment moves are never archive candidates; do not change their logic. Historical summaries must not double count adjustments. Prefer a separate archive subtotal instead of a running balance if selected archived movements are non-contiguous.
- Exclude suspect dates and incomplete imports; no inference of payment status or seasonal classification.
- Admin-only preview RPC must be verified for private-schema permissions and existing RLS in a disposable migrated database before deployment.
- Future orders/manufacturing use typed references with foreign keys, not unvalidated polymorphic IDs.

## Acceptance tests
1. Capture exact per-item balance_main/balance_rolls and all stock_moves, recon_sessions, recon_lines before/after archive and restore; compare both directions with EXCEPT ALL. Include kg/m/rolls and zero/negative balances.
2. Compare all group revisions, original links, audit/price states, invoice totals and customer sales aggregates before/after.
3. Verify unauthorized/anonymous preview/write/restore rejected; archived metadata does not leak to users without section access.
4. Test concurrent archive/edit, repeated archive requests, restore/rearchive, invalid date, pending import, linked return, approved or reviewed invoice, and merged delivery.
5. Verify active/archive/all lists and direct detail, historical totals, return lookup, order execution, new reconciliation, and import duplicate detection.
6. Dry-run first batch with live counts, exclude anomalies, verify backup/restore readiness, then activate with exact before/after balance comparison. Roll back via archive metadata restoration, not stock postings.
