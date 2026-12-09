# Central logical archive: implementation and release gates

The historical `sql/archive-foundation-draft.sql` is superseded. Apply **only**
`supabase/migrations/20261209093709_central_logical_archive.sql`, after the gates
below. No production migration or invoice archiving has been executed by this work.

## Behavior

- Archive metadata lives in private `archive_batches`, `archive_entries` and
  `archive_requests`. A partial unique index permits one active entry per stock
  document. Restore fills that entry's restoration fields; rearchive creates a new
  entry. Typed foreign keys retain original group and actor identities. There are
  no unchecked polymorphic document IDs. Future modules should introduce typed
  entry adapters sharing the batch/request/audit design and extend the module
  constraint; the current adapter handles stock documents only.
- Batch criteria have optional dates, party text, item UUID, subcategory, selected
  IDs, search text and batch UUID. Dates apply to every line, not just one matching
  line. Item/subcategory filters select the entire document. Dates are not seasons,
  financial periods, approval, payment, or settlement boundaries.
- Invalid dates (including the explicitly quarantined UUID, whether it identifies
  a movement or its group), returns, linked deliveries, financial/review/number
  records, orders, incomplete imports and mixed/adjustment documents are excluded
  with explicit reasons. No source dates are corrected.
- Preview returns full-set eligible totals, exclusion counts, paginated details
  and a token covering the complete eligible selection, revisions and source
  fingerprints. Apply recomputes eligibility and proof inside the transaction.
  A request UUID makes retries idempotent; reusing it with different arguments or
  another actor fails. Empty selections and operations over 5,000 documents fail.
- The first release allows only active administrators. Assistants, viewers and
  anonymous callers cannot preview, write, restore or read archive history.
  Existing permissions continue to govern document detail and return access.
  Private metadata is inaccessible directly, including to `service_role`.
- Archive and restore write metadata and `operation_events` only. They never update
  group revision/timestamps, stock moves, item balances, reconciliation records,
  quantity review state, invoice numbers or financial records. Restore does not
  grant permission to edit or bypass existing approval rules. Future financial
  closing must add its eligibility checks to the restore adapter as appropriate.

## Mutation safety and concurrency

Twenty triggers cover `stock_entry_groups`, `stock_moves`, `items`,
`finance_sales_invoices`, `customer_orders`, `import_batches`, `import_batch_lines`,
`app_private.quantity_reviews`, `app_private.sale_invoice_numbers` and
`app_private.invoice_deliveries`.

A statement trigger takes a transaction advisory lock shared with archive apply.
A row trigger then rejects changes affecting an archived document, including
privileged RPCs and direct SQL with ordinary triggers enabled. New returns may
reference an archived original; return limits still use `stock_return_remaining`.
Changing an original group ID, adding lines, merging/detaching, pricing, review,
import reposting and cascade updates cannot bypass the guards.

This first implementation conservatively serializes writes to these dependency
surfaces. Reads do not take the gate. `READ COMMITTED` is required; other isolation
levels fail closed to prevent checks against a stale archive snapshot. Existing
RPCs that acquire row locks before their first write can deadlock against an
archive operation; PostgreSQL aborts one transaction without partial writes.
Retry the complete transaction after refreshing. Load testing is required before
raising the 5,000-document cap or expanding to other ERP modules.

Historical item deletion is now explicitly rejected when movements or
reconciliation lines exist; the existing cascading foreign keys are not rewritten.
Changes to item IDs, unit types and color codes are blocked while the item has
archived movements. Names, category/subcategory organization, images, descriptions
and activation flags remain editable under the existing item permissions. Foreign keys to archive actors
retain identity history; deactivate former actors rather than deleting their
membership records.

Database owners/superusers can disable triggers and bypass permissions. These
controls govern application/API paths, not hostile database-owner intervention.

## UI and query paths

- `archive.html`, `js/archive.js`, `css/pages/archive.css`: administration page,
  summary, filters, manual/cross-page selection, select all eligible, exceptions,
  final confirmation, single/filtered/batch restoration, batch and event history.
- Sales/purchase review: active/archive/all scopes with SQL filtering, 20-group
  pages, matching-set totals and on-demand detail outside the current scope/page.
- Audit: active/archive/all scopes; state, dates, search and book filtering/sorting
  execute in SQL with 30 rows plus a next-page sentinel. Existing five-argument
  list callers receive the active queue.
- Pricing: archive scope filters on the server. Archived details remain readable
  and editing controls are disabled. Customer-account queries keep the original
  financial register and all historical totals.
- Item history: 50-row pages; the current total and **net archived movements** are
  separate SQL sums over all relevant rows. Adjustments remain active and never
  enter the archived subtotal. Invoice-number search is server-side. Partial or
  noncontiguous histories do not display misleading running/opening balances.
- Reports: date/material/party/source/employee/search predicates run before data
  transfer. Matching results are fetched with stable server ranges for complete
  totals/exports. The report deliberately materializes the full matching set for
  the existing grouping/export tools, rather than only its rendered page; an
  explicitly unbounded history can still be large. Pricing still loads its full
  selected archive scope before its existing local presentation filters.
- Inventory, reconciliation and customer financial aggregate views are unchanged.
  No global RLS archive filter exists. Shared cache/import-map versions were
  advanced consistently so old route/permission modules cannot hide the new page.

## Local verification

```sh
npm ci
npm run check
npm test
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm run test:browser
```

`tests/archive-system.test.mjs` applies the real migration chain to PGlite and
checks exact source snapshots, kg/metres/rolls, archive/restore/rearchive,
idempotency, invalidated previews, direct/privileged mutation guards, returns,
new reconciliation, import eligibility/reposting, access denial and code rollback.
Existing SQL regression scripts additionally exercise order execution, financial
approval, combined deliveries, detachment and quantity review.

`tests/native/archive-concurrency.mjs` requires a **disposable local PostgreSQL 17**
cluster listening on `127.0.0.1:55432`, with local test owner `archive_test` and no
production connections. It creates/drops its own database, applies the migration
chain and seven SQL regression scripts, and tests two independent connections.
It uses 532 synthetic items, 1,011 eligible synthetic documents/1,018 lines, one
quarantined date, 40 reconciliation sessions and 473 reconciliation lines. All
source tables/views are compared with bidirectional `EXCEPT ALL` after archive
and restore. A direct edit without manually increasing revision invalidates proof.

For the optional Node driver, install `embedded-postgres@17.6.0-beta.15` into a
separate tools directory, not project dependencies. Set `ARCHIVE_PG_TOOLS` to that
directory (default `/tmp/archive-pg-tools`). The package's native PostgreSQL
binaries can provision the local cluster; use its bundled libraries/symlinks as
required. No production environment variables or credentials are read.

```sh
node tests/native/archive-concurrency.mjs
```

Browser tests mock the API boundary, execute actual page modules and test mobile
and desktop layout, confirmation payload and access control. They do not replace
native SQL/security/locking tests or hosted PostgREST validation.

## Production release gates

1. Confirm a current Supabase backup, retention/recovery point and a demonstrated
   restore path. The connected tools used here cannot verify backup restorability.
2. If approved, rehearse on a temporary copy of the minimal production stock data.
   Production transaction/reconciliation copies require explicit approval and
   isolated temporary storage; never upload their data to this repository.
3. **Do not run `supabase db push` blindly.** The hosted migration timestamps differ
   from the repository's historical filenames even when their logical names
   correspond. Reconcile migration history separately; apply only this new archive
   migration after confirming current function/schema compatibility. Do not rerun
   historical import/account/finance migrations against production.
4. Exercise the hosted RPCs as a real signed-in administrator and as denied roles;
   verify Data API schema refresh, computed fields, grants, RLS and advisors. Local
   PostgreSQL tests do not validate the hosted gateway or Auth integration.
5. Release the matched UI/cache version. Before archiving, capture a consistent
   reference for **each** item and all protected source/financial/reconciliation
   records. Coordinate a maintenance window so unrelated business writes do not
   invalidate the comparison.
6. In Archive Management, choose `before = 2026-10-01`, inspect every exception,
   select the complete intended documents, and review the final fresh preview.
   Do not hardcode the historical count or use a token from local/synthetic tests.
7. Apply once using the reviewed request UUID. Repeat exact per-item and source
   comparisons. Trial restore and rearchive only the approved trial scope, retaining
   every history entry. Release bulk archival only after all gates pass.

## Rollback

Restore active entries through the normal authenticated administrator API/UI,
using fresh restore previews. This changes only metadata and appends audit events.
Compare every stock/reconciliation/financial source again. Keep all archive history.

For a code rollback, first restore **all** active entries and verify there are zero
remaining. `sql/archive-disable.sql` refuses to proceed while any active entry
exists. It removes only the new dependency triggers and revokes archive write RPC
execution, retaining metadata/audit/read functions. Then roll the UI back to its
previous commit. The rollback gate and retained history are tested locally.

Never delete stock moves, reset revisions, remove old reconciliation records or
post opening/compensating movements to undo an archive operation.

Re-enabling after a code rollback requires a new migration restoring the gates and
write grants. Do not recreate/drop metadata tables or discard retained history.

## Approved redacted-data rehearsal

`tests/native/archive-rehearsal.mjs` can rehearse an explicitly approved, redacted
snapshot against the current source function/constraint/trigger/RLS definitions.
It accepts data and schema JSON files outside the repository, verifies every item
balance against the production reference before testing, applies the archive
migration locally, compares source rows in both directions after archive/restore,
and verifies item-history subtotals, return creation, new reconciliation and
ordinary catalogue editing. Actual prices/contact data are not required: dependency
rows are marked with synthetic values, so this is not a monetary-data replica.

The runner only accepts the dedicated localhost cluster (`archive_test`, port
55432, `/tmp/archive-pg-native`), never a production URL. Inputs are column-allowlisted;
result paths cannot target the checkout or follow a final symlink. It drops its
rehearsal database even on failure. Never commit its data, reports or preview CSVs.

```sh
node tests/native/archive-rehearsal.mjs /tmp/approved-stock.json /tmp/source-schema.json /tmp/private-rehearsal-result.json
```

A higher-precision legacy adjustment regression verifies that item-history current
balance comes from `inventory_balances`, including its existing precision rules.
Raw source quantities are not rounded or rewritten. Unit/code/ID changes remain
blocked for archived material identities, while names and regrouping remain usable.
