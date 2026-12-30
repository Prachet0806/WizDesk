# How WizDesk works

[README](../README.md) · [Deployment](deployment.md)

## Who may do what

A workspace is a **team** with one leader. Tasks belong to the team; there are no projects or finer permissions. `users/tests/test_authorization_matrix.py` tests these rules.

| Actor | View tasks and their history | Create, edit, delete tasks and subtasks | Take a free subtask | Report progress | Approve or remove members |
| --- | --- | --- | --- | --- | --- |
| Current team leader | Yes | Yes | No, assigns instead | On any assigned subtask | Yes |
| Approved member | Yes | No | Yes | On their own subtasks | No |
| Pending or rejected member | No | No | No | No | No |
| Anyone from another team | No | No | No | No | No |
| Not signed in | No | No | No | No | No |
| `ADMIN` role | Yes, in their team | No | No | No | No |

- `ADMIN` is only a stored label. Django admin is separate: it needs `is_staff` and Django's own permissions, whatever the role.
- Role, team and approval are read from the database on every request, so a change applies at once, even to someone already signed in. Changes by a leader check this again while holding a lock.

## Joining, leaving and moving

- Creating a team makes you its leader. With email verification on, the team appears once the email is verified.
- Joining needs the team's join code and then the leader's approval. The code can be used by many people and does not expire. The leader can replace it on the People screen, which stops the old one.
- A member can ask to move to another team with that team's code. Their current leader approves first, then the new one. Leadership itself cannot be handed over in the app.
- Leaving a team, by removal, rejection or a move, frees unfinished subtasks. Finished ones keep the person's name. Rejection and removal also cancel open requests to move.
- Removal does not delete the account. That person can register again with the same email and password and a join code. A rejected person can do so with another team's code.

## Tasks

- **Saving needs the version you saw.** A task `PUT` or `PATCH` must send the last `updated_at` as `expected_updated_at`; an older one gets a 409. Subtasks left out of the request stay as they are; only `deleted_subtask_ids` removes them.
- **Combining happens in the browser.** After a 409, `combine.js` compares what the person opened, what they typed and what is saved now, and then saves again. The server's rule stays the same.
- **Single subtask actions** (take, report progress, assign) lock the task instead and need no version.
- **Status follows the subtasks.** A task is completed when all of them are. A task without subtasks can be completed directly. An archived task stays archived, and its subtasks can only be changed through the task's edit form.
- **Bad input** gets a 400, for example a wrong date, status or person. An unknown priority is ignored: the old one stays, and new items get `medium`. Deadlines need a time zone.
- **History:** `GET /api/tasks/<id>/history/` returns the newest 50 changes. Changes made in Django admin are missing, and events from before December 2026 have no details. Deleting a task clears the names and titles from its events.
- **Audit:** task, membership, move and password reset changes write an audit event in the same transaction. Staff can read them in Django admin.
- **Performance screen:** completed out of assigned subtasks for current members, over all time. It does not measure how productive someone is.

## The demo

`users/demo.py` gives each visitor their own team. After a day it can no longer be opened, and it is deleted when someone starts the next demo. At most 100 exist. The team's ID in the copied link is what lets a second window in; it never opens a real team. Demo people have no password and get no email. Real accounts and demo teams cannot mix. `DEMO_ENABLED=False` switches the demo off.

## Signing in

- Signing in sets two cookies that page scripts cannot read: an access token (15 minutes) and a refresh token (7 days). Changes also need a CSRF token. The API accepts `Authorization: Bearer` with an access token too, but not Django's session cookie. Local storage holds only the person's profile and the colour theme.
- Each refresh replaces both tokens and blocks the old refresh token. Tabs share one refresh where the browser supports Web Locks.
- Logging out blocks the refresh token and clears the cookies. A copied access token would still work until it expires. If the server cannot be reached, the page says so and stays signed in.
- A new password signs the person out everywhere.
- Passwords need 8 characters and must not be common, only digits, or too close to the name or email.

**Email verification** is off locally and required in production. Links last 24 hours; password reset links last one hour and work once. Registration, "send again" and password reset give the same answer whether or not the email is known. If sending fails, the account stays unverified and the person can ask for another email. Locally, emails are printed in the console.

## Limits

| Requests | Limit |
| --- | --- |
| Log in, verify email, reset password | 30 a minute |
| Register, send verification again | 20 a minute |
| Start or open a demo | 30 an hour |
| Tasks and membership changes | 60 a minute |
| All requests, signed in / not signed in | 1,000 / 100 an hour |

- Limits count per person, or per address when not signed in. They are kept in memory, or in Redis when `CACHE_URL` is set. They slow abuse down but are no firewall.
- Lists come in pages of 100, and the dashboards load every page to count and filter. Very large teams would need filtering on the server.
- Open tabs refresh every minute, less often after errors or with many pages, and not while hidden.

## Where things are

| Path | What it holds |
| --- | --- |
| `wizdesk_backend/wizdesk_backend/` | Settings and addresses |
| `wizdesk_backend/users/` | Accounts, teams, permissions, sign-in, audit, demo |
| `wizdesk_backend/tasks/` | Tasks and subtasks; `services.py` holds the locking and saving rules |
| `frontend/index.html`, `js/auth.js` | Login, registration, password reset |
| `frontend/desk.html`, `js/desk.js` | What both dashboards share; each adds its own page and script |
| `frontend/js/api.js` | Requests, sign-in renewal, pages, automatic refresh |
| `frontend/js/combine.js` | Rules for combining two edits |
| `frontend/css/app.css` | Styles; the colours are at the top |
