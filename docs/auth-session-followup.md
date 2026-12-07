# Session review follow-up

Baseline: `cebd702fb0b3779dc173a07198848ce495e6d59c` (PR #69 and the login import map follow-up).

## Fixed behavior

All 38 application/login HTML pages now resolve the authentication module graph
to `auth-session-3`. Explicit login and session UI entry scripts use that release
as well. The import maps precede every module script, including the standalone
order preview and stock sticker pages. Previously the login page could load the
new SDK wrapper and then navigate into a protected page with an older cached
wrapper, producing a missing `watchSharedSession` export and leaving the gate
closed. Business modules and database permissions are unchanged.

A tab that successfully selects a temporary session retains its private storage
selection after that token is removed. Logout, expiry and revocation therefore
cannot make that tab silently adopt another user's session from localStorage.
An explicit successful remembered login clears that selection. Existing private
tokens are migrated when read; remembered tokens retain their original key.
The selection marker is per-tab and contains no credentials. Other tabs' valid
shared sessions remain intact. Closing a tab ends its private storage lifetime,
subject to the browser's session restore behavior documented in auth-rollout.md.

## Regression coverage

`tests/browser/session-sdk.spec.js` bundles the same pinned Supabase JS version
as production. All backend HTTP responses are intercepted; tests never use real
employee credentials or modify production. Coverage includes private logout
with a different shared user, explicit switching back to remembered login,
direct protected links with stale modules, transient refresh responses
(408, 429, 500, 503), recovery and a rejected refresh token.

`tests/auth-release.test.mjs` verifies every module page has the same import map
before its scripts and that entry scripts use the matching release.

The browser restart regression now closes pages before closing the first
persistent context. This prevents restored pages loading an unmocked SDK before
the new context's route handlers are installed. Local storage remains in the
profile and is still checked after restarting Chromium. This is a test harness
change, not a production timeout increase or an assertion removal.

`npm run test:auth-browser` runs the real SDK scenarios on mobile Chromium and
WebKit profiles. It also covers connection loss, timeouts, membership service
failure, deactivation, removal of administrator access and password recovery
isolation. CI installs both engines and runs these tests on every change.
The complete results and remaining device coverage are recorded in the pull
request. These profiles are not physical Android, Samsung Internet, Safari or
device reboot tests. Recovery email delivery and live administrator actions
remain outside these isolated regressions.

## Deployment and rollback

No SQL migrations, Auth settings, user roles or RLS policies are changed.
Production SDK stays at 2.102.1; SDK/esbuild additions are development dependencies
for tests. A previously loaded HTML document can still retain its old import
graph until refreshed; the new maps take effect on the next document load.

For rollout, require the CI checks including both mobile engine profiles,
deploy through the existing Pages workflow, verify the auth import map on both
login and a protected page, and check sign-out behavior in the automated suite.
Revert the PR commit to return to the baseline. No database rollback is needed.
Do not clear all users' site data as a migration step. Physical device follow-up
must remain identified as unperformed until actually completed.

## Face or fingerprint sign-in

Passkeys are the appropriate mechanism: the phone verifies the user locally
using a biometric or screen lock; the server verifies a signed challenge and
does not receive a face image or fingerprint. This does not replace account
activation checks or RLS.

The official [Supabase passkey guide](https://supabase.com/docs/guides/auth/passkeys)
currently labels support experimental and requires Supabase JS 2.105.0 or newer.
The production client is 2.102.1. Enabling this needs a separate reviewed SDK
upgrade, Auth configuration and a stable relying-party domain/origin, followed
by device testing, enrollment/removal controls and a password fallback. No
passkey capability or enrollment button is enabled by this repair.
