# WizDesk

*WIZDESK*

A team task manager built around **what happens when two people act at once**. Leaders and members share tasks, claims, and leadership transfers; key mutations use transactions, conflict detection, and audit records.

![WizDesk leader overview: tasks due next, a join request waiting for approval, and open work per person](docs/screenshots/overview.png)

```mermaid
flowchart LR
  U[Task or membership mutation] --> A[Authorize team membership]
  A --> L[Lock rows or compare task revision]
  L --> M[Apply task or membership mutation]
  M --> E[Write audit event in transaction]
  L --> C[409 on stale task edit]
```

**What's different**

- **Aggregate task edits reject stale revisions.** Every task PUT/PATCH requires `expected_updated_at`; stale revisions return 409. Omitted subtasks remain; deletion uses explicit IDs.
- **Two people's edits are combined.** After a 409 the editor fetches the newest version and puts the person's own changes on top. It asks only where both changed the same thing, or where one removed what the other changed.
- **Every task tells its story.** Leaders and members can read who took, finished, moved or renamed what.
- **Races are serialized.** PostgreSQL row locks cover membership changes, assignments, claims, completions, and refresh rotation, with a PostgreSQL race suite.
- **Leadership transfer follows explicit transitions.** Removing or transferring a member releases unfinished work; completed work retains its original user and team for history.
- **Audit is transactional.** Task, membership, transfer, and password-reset mutations write audit events in the same transaction.

**Try it without an account:** *Try as leader* and *Try as member* on the login page open a private sample team that is deleted after a day. *Copy link* opens the same team in a private window, so both roles can edit one task side by side.

**Verification:** CI defines Django tests against SQLite and PostgreSQL, JavaScript tests, Playwright workflows, and a Docker smoke job. The [deployment smoke workflow](.github/workflows/deployment-smoke.yml) checks a deployed service; the [authorization matrix](docs/authorization_matrix.md) documents team isolation.

## Screenshots

The names and tasks shown are sample data.

| Task details | New task |
|---|---|
| ![Task list with one task open, showing its subtasks and the person on each](docs/screenshots/task.png) | ![New task form with a subtask, its person, priority and due date](docs/screenshots/new-task.png) |

| People | Performance |
|---|---|
| ![Team join code, members and their open and completed subtasks](docs/screenshots/people.png) | ![Completion rate for the team and for each person](docs/screenshots/performance.png) |

![Sign-in page with tabs to log in, join a team or create a team, and buttons to try a demo](docs/screenshots/sign-in.png)

## Local setup

Use Python 3.12 and Node 22+ for frontend tests. Check that `python --version` reports 3.12 and `python -m pip --version` works before creating a virtual environment. A private `SECRET_KEY` is required. `.env.example` defaults to local SQLite and disabled email verification; it contains no enabled remote database connection.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env
# Replace SECRET_KEY with a private random key before starting.
cd wizdesk_backend
python manage.py migrate
python manage.py runserver
```

Open http://127.0.0.1:8000. Register a leader and sign in to find the team code on the leader dashboard. Register a member with that code, then approve the membership. Do not copy the example over an existing `.env`.

## Behavior and architecture

- `wizdesk_backend/wizdesk_backend/` contains canonical settings, URLs, WSGI and ASGI.
- `users/permissions.py` and `users/authentication.py` enforce active, approved, current team membership on access and refresh. When verification is enabled, email must be verified. Only the actual team leader can manage tasks and membership.
- `tasks/serializers.py` validates complete request payloads before mutation. Invalid dates, statuses, text types and assignees return 400. Unknown string priorities preserve an existing priority or use the model default `medium` for new records.
- `tasks/services.py` applies task edits atomically. Every task PUT/PATCH requires the last seen `updated_at` as `expected_updated_at`; a stale revision returns 409. The editor sends updated/new subtasks and explicit `deleted_subtask_ids`. Omitted subtasks are preserved; omission does not mean deletion.
- Task status derives from child progress when children exist. Tasks without children retain explicit completion. Archived tasks stay archived. Direct child mutations require unarchiving first; a leader can edit an archived aggregate while preserving the archive.
- Removing or transferring a member releases unfinished work. Completed assignments retain the original user and task team for history. Removal detaches membership rather than deleting the account; that person can register again with the same email and password and a team code, then wait for approval. A rejected person can do the same with another team's code. Pending transfers are canceled when membership is rejected or removed.
- PostgreSQL row locks serialize membership changes, assignments, claims, completions and refresh rotations. SQLite is suitable for local development; the concurrency suite specifically requires PostgreSQL.
- Task, subtask, membership, transfer and password reset mutations write database audit events in the same transaction. Task and subtask events also store what changed, which `GET /api/tasks/<id>/history/` shows to the team (newest 50). Changes made in Django admin are not part of it. Deleting a task clears the stored names and titles from its events. Staff can inspect the read-only audit model in Django admin. Application logs are JSON lines on standard error for Northflank ingestion.
- The actor policy and its tested team isolation boundary are documented in [the authorization matrix](docs/authorization_matrix.md). Tasks belong directly to teams; WizDesk has no separate project permission layer.
- List APIs use page-number pagination: `{count, next, previous, results}`. Dashboard helpers follow same-origin pages to retain their existing whole-team displays.
- The Performance screen counts current members' assignments within the current team, across all time, from the task list the dashboard already has. Completion rate is a ratio of completed to assigned subtasks, not a measure of individual productivity.
- `frontend/js/api.js` owns authentication, refresh rotation, logout, error normalization, page traversal and polling. Both tokens rotate together. Concurrent requests share refresh; supported browsers also coordinate refresh across tabs using Web Locks. Logout blacklists the submitted refresh token and clears session keys; if the server cannot be reached, the page says so and stays signed in. An already-issued access token can remain valid until expiry, provided membership remains eligible.
- `frontend/js/combine.js` holds the rules for combining edits, without page access; `leader-dashboard.js` asks about the clashes and saves again with the newest revision. The server still refuses every stale save.
- `users/demo.py` creates the demo teams. Each new demo first deletes demo teams older than a day and keeps at most 100. Demo people have no password and get no email; real accounts cannot join or move into a demo team, nor the other way round. Set `DEMO_ENABLED=False` to switch it off.
- `frontend/desk.html` and `frontend/js/desk.js` hold what both dashboards share; each dashboard adds its own screens and script. `frontend/index.html` with `frontend/js/auth.js` serves login, both sign-up pages and password reset. Colours are set once, at the top of `frontend/css/app.css`. Editable user content is escaped; tasks with identical titles group by ID. Datetime inputs convert local time to explicit UTC instants. Dialogs manage focus, keyboard navigation and Escape.
- Automatic refresh runs only in visible tabs, waits for previous refresh completion, backs off on failures, and scales its interval with page/request count. Changes initiated by the user refresh the relevant display immediately.

## Email verification

Set `EMAIL_VERIFICATION_REQUIRED=True`, configure Resend's HTTPS API through `django-anymail[resend]`, and set `RESEND_API_KEY`, `DEFAULT_FROM_EMAIL`, and `FRONTEND_URL`. Verify a sending domain with Resend before using a sender on it. Verification links expire after 24 hours, bind the user/email/role/password, and cannot verify the other registration role. Registration pages consume the link and remove the token from the address bar. Resend is available on the registration page.

Registration acceptance and resend responses deliberately do not guarantee delivery or disclose whether an email is registered. With verification disabled, new and existing addresses receive the same acceptance response; successful leaders find their team code after signing in. API delivery failure leaves an unverified account available for resend. Delivery errors omit tokens and addresses. Gunicorn access logs omit query strings and referrers. Development console email delivery intentionally prints the email; never use that backend for production mail.

Verification defaults to disabled. In that mode, leaders get a team immediately and members still require leader approval. Names support Unicode letters and combining marks, spaces, apostrophes, periods and hyphens. Passwords require at least eight characters and pass Django's common, numeric and account-similarity checks; special characters are optional.

The sign-in page links to password recovery. Reset requests give the same response for known and unknown accounts, use the `auth` rate limit, and email a one-hour link. Confirmation validates the new password and makes the link unusable. Existing access and refresh tokens fail after a password change. Configure the Resend API backend and `FRONTEND_URL` before enabling account recovery in a hosted deployment; the console email backend is for local development only.

The API accepts bearer JWTs, not Django session cookies. Django admin keeps CSRF protection for session-authenticated writes. Enabling the password claim on JWTs forces users holding tokens from older releases to sign in again once; it also makes later password changes revoke those tokens immediately.

## Verification

Run backend commands from `wizdesk_backend/` so Django discovers all app tests:

```powershell
python manage.py test --settings=wizdesk_backend.test_settings --noinput
python manage.py makemigrations --settings=wizdesk_backend.test_settings --check --dry-run
```

Tests default to an isolated in-memory SQLite database, a dedicated test signing key, and local memory email/cache. To run the PostgreSQL races against a disposable test server, set `TEST_DATABASE_URL` first. Django creates and removes a test database; do not point this at a production account.

```powershell
$env:TEST_DATABASE_URL='postgresql://test_user:TEST_PASSWORD@localhost:5432/postgres'
python manage.py test --settings=wizdesk_backend.test_settings --noinput
```

From the repository root:

```powershell
npm ci
npm test
npx playwright install chromium
$env:PYTHON='.venv/Scripts/python.exe'
npm run test:browser
```

Browser tests create a disposable SQLite database and serve fixtures on 127.0.0.1:8019. They do not use the application's configured database. To use an installed browser instead, set `BROWSER_EXECUTABLE` to its executable path. GitHub Actions runs SQLite, PostgreSQL races, JavaScript tests, browser workflows, migration checks, production static checks and a production Docker smoke test.

## Existing data and rollout

Back up the database before migration. The new migrations enforce case-insensitive email uniqueness and valid task/subtask state choices. Existing conflicting records must be resolved before these constraints can be applied.

```powershell
# Read-only audits, using the application's intended database configuration:
python manage.py audit_memberships
python manage.py repair_task_states
python manage.py migrate --plan
```

Review duplicate identities, invalid priorities/progress, obsolete transfers, leader ownership, and accounts without a team. `repair_task_states` defaults to dry run. After reviewing a backup and its output, `--apply` repairs deterministic state drift; it does not merge identities, invent completion timestamps, or infer the intended timezone of historical deadlines. Resolve ambiguous records manually, then run `migrate`. No data audit or repair is run automatically during application requests or build.

The [portfolio deployment runbook](docs/pilot_deployment.md) covers Render Free, Neon, Resend, acceptance, and rollback. Hosted startup requires a PostgreSQL `DATABASE_URL`; `MIGRATION_DATABASE_URL` supplies the direct Neon connection for config validation and migrations at container startup. Render Free has no pre-deploy command or one-off job, so migrations run on each service start and must remain repeatable. Set `SECURE_SSL_REDIRECT=True`, `SESSION_COOKIE_SECURE=True`, `CSRF_COOKIE_SECURE=True`, and `SECURE_HSTS_SECONDS=31536000`. On the shared Render hostname, keep `SECURE_HSTS_INCLUDE_SUBDOMAINS=False` and `SECURE_HSTS_PRELOAD=False`. Set `NUM_PROXIES` as the runbook describes. Run one worker with `WEB_CONCURRENCY=1`; DRF throttles are application rate limits, not an atomic perimeter defense.

`build.sh` installs dependencies and collects static without database migration. The Dockerfile selects Python 3.12 for the Render service; `.python-version` selects the 3.12 series for local version managers and native Python deployments. In the Render image, `render-start.sh` invokes `release.sh` with `MIGRATION_DATABASE_URL`, then starts Gunicorn using the pooled `DATABASE_URL`. `/health/` is unthrottled liveness; `/ready/` checks the database and returns 503 when it is unavailable. WhiteNoise serves manifest-named static assets. The Docker CI job checks migrations and the service endpoints against disposable PostgreSQL. After deployment, run the `Deployment smoke` GitHub Actions workflow with the HTTPS service URL, or run `python scripts/smoke_deployment.py --base-url https://your-host` locally. The smoke checks readiness, static assets, invalid-login behavior and HSTS.

For PostgreSQL recovery, take an encrypted `pg_dump --format=custom` backup before schema changes and keep it outside the Render container. Restore a copy to a separate disposable database with `pg_restore`, run `migrate --plan`, and verify `/ready/` and representative team records before relying on that backup. `scripts/probe_postgres_backup.py` verifies schema and sample task recovery on a disposable local cluster; `scripts/probe_postgres_restart.py` verifies rollback after an immediate PostgreSQL stop. Both require an explicitly named `wizdesk-pg-*` data directory and a nondefault local port. Repository CI cannot prove external backup retention or recovery time.

Docker Compose uses private passwords supplied through environment variables, a separate migration service, PostgreSQL and Redis. No source bind mounts hide the image's collected static assets. `docker compose up --build` is a local deployment option after setting `SECRET_KEY` and `POSTGRES_PASSWORD`; it changes its own container database, so inspect the configuration first.

Demo seeding is development-only, requires explicit strong credentials and an `example.com` address, and refuses to overwrite an existing account or team:

```powershell
python manage.py seed_test_data --email leader@example.com --password YOUR_STRONG_DEMO_PASSWORD --team-code DEMO01
```

## Practical limits

The dashboards still load all pages for aggregate counts and client-side filtering. Very large teams would benefit from server-filtered views and visible pagination controls. Tokens are kept in HttpOnly cookies that page scripts cannot read; local storage holds only the signed-in person's profile and the colour theme. Resend credentials, a live deployment, external backups and hosted data must be verified in the target environment.
