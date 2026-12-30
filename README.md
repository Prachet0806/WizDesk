# WizDesk

A team task manager built around **what happens when two people act at once**. A leader plans tasks and gives out subtasks; members take them and report progress. Edits made at the same time are combined, and every change is recorded.

![WizDesk leader overview: tasks due next, a join request waiting for approval, and open work per person](docs/screenshots/overview.png)

```mermaid
flowchart LR
  U[Someone saves a task] --> A[Check team and role]
  A --> L{Changed since they opened it?}
  L -- No --> M[Save the task and its history together]
  L -- Yes --> C[Refuse with 409]
  C --> B[Browser combines both edits and asks about clashes]
  B --> U
```

**What's different**

- **Two people's edits are combined.** The server refuses to save over a newer version. The editor then puts the person's changes on top of it, and asks only where both changed the same thing or one removed what the other changed.
- **Every task tells its story.** The whole team can read who took, finished, moved or renamed what.
- **Races are tested.** Row locks protect claims, assignments, membership changes and sign-in renewal, and a PostgreSQL test suite runs them against each other.
- **Work survives people leaving.** Removing a member, or moving them to another team, frees their unfinished subtasks and keeps their name on finished ones.

**Try it without an account:** *Try as leader* and *Try as member* on the login page open a private sample team that lasts a day. *Copy link* opens the same team in a private window, so both roles can edit one task side by side.

| More | |
|---|---|
| [How it works](docs/how-it-works.md) | Permissions, editing rules, sign-in, limits, and where the code lives |
| [Deployment](docs/deployment.md) | Render, Neon and Resend setup, updates, backups and problems |

## Screenshots

The names and tasks shown are sample data.

| Task details | New task |
|---|---|
| ![Task list with one task open, showing its subtasks and the person on each](docs/screenshots/task.png) | ![New task form with a subtask, its person, priority and due date](docs/screenshots/new-task.png) |

| People | Performance |
|---|---|
| ![Team join code, members and their open and completed subtasks](docs/screenshots/people.png) | ![Completion rate for the team and for each person](docs/screenshots/performance.png) |

![Sign-in page with tabs to log in, join a team or create a team, and buttons to try a demo](docs/screenshots/sign-in.png)

## Run it locally

You need Python 3.12. Node 22 or newer is only for the frontend tests.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
Copy-Item .env.example .env   # Skip this if you already have a .env: it would be overwritten.
# Put a private random SECRET_KEY in .env before going on.
cd wizdesk_backend
python manage.py migrate
python manage.py runserver
```

Open http://127.0.0.1:8000. The quickest look is the demo on the login page. To set up a real team, create one, sign in, and find the join code on the **People** screen. A member registers with that code, and the leader approves them.

The example settings use a local SQLite file and need no email. If your `.env` has a `DATABASE_URL`, every command here, `migrate` included, works on **that** database.

To create a leader from the command line, for development only:

```powershell
python manage.py seed_test_data --email leader@example.com --password YOUR_STRONG_DEMO_PASSWORD --team-code DEMO01
```

### With Docker

Set `SECRET_KEY` and `POSTGRES_PASSWORD` in `.env`, then run `docker compose up --build` and open http://localhost:8000. It starts its own PostgreSQL and Redis and ignores `DATABASE_URL`.

## Tests

Backend, from `wizdesk_backend/`:

```powershell
python manage.py test --settings=wizdesk_backend.test_settings --noinput
python manage.py makemigrations --settings=wizdesk_backend.test_settings --check --dry-run
```

These use SQLite in memory, which skips the race tests. To include them, first point `TEST_DATABASE_URL` at a PostgreSQL server you can throw away, never a production one:

```powershell
$env:TEST_DATABASE_URL='postgresql://test_user:TEST_PASSWORD@localhost:5432/postgres'
```

Frontend, from the repository root:

```powershell
npm ci
npm test
npx playwright install chromium
$env:PYTHON='.venv/Scripts/python.exe'
npm run test:browser
```

Browser tests start their own server on 127.0.0.1:8019 with a temporary database. Set `BROWSER_EXECUTABLE` to use a browser you already have.

[GitHub Actions](.github/workflows/ci.yml) runs all of this on every push, on SQLite and PostgreSQL, checks the production settings, and builds and starts the Docker image.
