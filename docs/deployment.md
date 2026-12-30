# Deploying WizDesk: Render, Neon and Resend

[README](../README.md) · [How it works](how-it-works.md)

One Docker web service on Render Free, a Neon PostgreSQL database, and Resend for email. This suits a portfolio or demo. It is not a production setup: Render Free sleeps after 15 minutes without visitors, takes about a minute to wake up, can restart at any time, and loses local files when it does.

## 1. Neon

Create a project and copy two connection addresses, both with TLS: the **pooled** one for the app and the **direct** one for database updates. Choose a region near the Render service. In December 2026 the Free plan allowed 1 GB and 100 CU-hours a month per project; check the [current limits](https://neon.com/docs/introduction/plans).

## 2. Resend

Verify a domain you own and create an API key. Render Free blocks the usual email ports, so WizDesk sends through Resend's web API.

## 3. Render

Create a Docker web service from the repository with the root `Dockerfile` and the health check path `/ready/`. Set these variables there and never commit them:

```text
DEBUG=False
SECRET_KEY=<private random key, at least 50 characters>
DATABASE_URL=<Neon pooled URL with TLS>
MIGRATION_DATABASE_URL=<Neon direct URL with TLS>
ALLOWED_HOSTS=<service>.onrender.com
CSRF_TRUSTED_ORIGINS=https://<service>.onrender.com
FRONTEND_URL=https://<service>.onrender.com
EMAIL_VERIFICATION_REQUIRED=True
EMAIL_BACKEND=anymail.backends.resend.EmailBackend
RESEND_API_KEY=<private API key>
DEFAULT_FROM_EMAIL=WizDesk <noreply@your-verified-domain.example>
SECURE_SSL_REDIRECT=True
SESSION_COOKIE_SECURE=True
CSRF_COOKIE_SECURE=True
SECURE_HSTS_SECONDS=31536000
SECURE_HSTS_INCLUDE_SUBDOMAINS=False
SECURE_HSTS_PRELOAD=False
WEB_CONCURRENCY=1
NUM_PROXIES=<see below>
LOG_LEVEL=INFO
```

The two HSTS options stay `False` because the `onrender.com` name is shared. Keep one worker: more need a shared Redis cache in `CACHE_URL` for the rate limits. Optional: `DEMO_ENABLED=False` hides the demo buttons, and `SIMPLE_JWT_SIGNING_KEY` signs the sign-in tokens with a key other than `SECRET_KEY`.

**What happens at each start:** `render-start.sh` runs `release.sh`, which uses the direct address to check these settings, update the database and delete expired sign-in tokens. It stops if a required setting is missing or unsafe. Then Gunicorn starts with the pooled address. Render Free has no separate step for database updates, so they must be safe to run again. `DATABASE_URL_UNPOOLED`, the name Neon's command line tool uses, works in place of `MIGRATION_DATABASE_URL`.

### NUM_PROXIES

This is the number of proxies that add an address to `X-Forwarded-For`. Rate limits use it to find the caller's real address. Unset or too high, callers can invent an address and dodge the limits. Too low, all visitors can share one limit. Start at 1 and check both points:

1. Send 31 wrong logins within a minute, each with a different made-up `X-Forwarded-For` value. The 31st must return 429.
2. Straight away, try to sign in from another network, such as a phone on mobile data. It must not return 429.

If either fails, raise the number by one and repeat. Keep the lowest number that passes both. Try at most three times an hour, because there is also a limit of 100 requests an hour.

## 4. Check it

1. Wake the site by opening it. Then run the **Deployment smoke** workflow on GitHub with its address, or `python scripts/smoke_deployment.py --base-url https://<service>.onrender.com`. It checks the app, the database, static files, a refused login and HSTS.
2. Open the demo in both roles.
3. With two real inboxes, register a leader and a member, verify both, approve the member, finish a task and reset a password.
4. Restart the service and confirm the accounts and tasks are still there.

`/health/` says the app is running. `/ready/` also checks the database and returns 503 without it. Logs are JSON lines, next to Gunicorn's own.

## Updating a running site

1. Wait until the GitHub checks for the commit pass.
2. If the database structure changes, make a backup first.
3. Deploy. The new version updates the database as it starts.

If you update the hosted database by hand, for example with `migrate` on your computer, deploy the matching code right away. Older code can fail on a newer database.

If an update stops because old records break a new rule, look at them first. Run these from `wizdesk_backend/`. They change nothing:

```powershell
python manage.py audit_memberships      # Duplicate emails, wrong leaders, accounts without a team, old move requests
python manage.py repair_task_states     # Task states, priorities and dates that do not fit together
python manage.py migrate --plan
```

After a backup, `repair_task_states --apply` fixes the clear cases. Fix the rest by hand.

## Backups and going back

- Neon Free can restore only the last hours, so also keep your own copy outside Render. Use the direct address: `pg_dump --format=custom`, stored encrypted.
- Test a backup before relying on it. Restore it with `pg_restore` into a separate database, run `migrate --plan`, and check `/ready/` and a few teams.
- If a deploy fails before the database was updated, redeploy the last working commit. If it was updated, first check that the older code works with the new structure.
- `scripts/probe_postgres_backup.py` and `scripts/probe_postgres_restart.py` test restoring and crash safety on a throwaway local PostgreSQL. They refuse any data folder not named `wizdesk-pg-*`, and port 5432.

## Problems

| What you see | Likely cause |
| --- | --- |
| `server closed the connection unexpectedly` or a timeout when connecting to Neon from your computer | A VPN, firewall or network blocks port 5432. Turn the VPN off or try another network. |
| `Production configuration failed: …` in the Render log | The settings it names are missing or unsafe. |
| `NUM_PROXIES is not set` in the Render log | Only a warning, but callers can dodge the rate limits. |
| "Try as leader" is missing | `DEMO_ENABLED` is `False`, or an older version is still deployed. |

## Other files

`build.sh` installs and collects static files on a host without Docker; it does not update the database. `neon.ts` is for the Neon command line tool: new branches of the database expire after 7 days. The app uses neither.
