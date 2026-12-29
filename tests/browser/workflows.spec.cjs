const {test, expect} = require('@playwright/test');

let errors;
test.beforeEach(({page}) => {
  errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const ready = (page) => expect.poll(() => page.evaluate(() => typeof loaded !== 'undefined' && loaded)).toBe(true);
const fits = (page) => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
async function login(page, role) {
  await page.goto('/');
  await page.getByLabel('Email').fill(`${role}@example.com`);
  await page.getByLabel('Password', {exact: true}).fill('OceanWaves!2031');
  await page.getByRole('button', {name: 'Log in'}).click();
  await expect(page).toHaveURL(new RegExp(`${role}-dashboard`));
  await ready(page);
}
// Uses the page's own signed-in connection. Redraws after changes made this way need load().
const api = (page, path, method, body) => page.evaluate(([path, method, body]) => call(path, method, body), [path, method, body]);
const memberId = (page) => page.evaluate(() => members[0].id);

test('leader dashboard loads all pages and slash aliases resolve assets', async ({page}) => {
  await login(page, 'leader');
  expect(await page.evaluate(() => allTasks.length)).toBeGreaterThanOrEqual(25);
  await page.goto('/leader-dashboard/');
  await ready(page);
  await expect(page.locator('#team-name')).toHaveText('Browser Test Team');
  expect(await page.evaluate(() => allTasks.length)).toBeGreaterThanOrEqual(25);
  for (const alias of ['/register-leader/', '/member-register/', '/reset-password/', '/index.html']) {
    await page.goto(alias);
    await expect(page.locator('#form')).toBeVisible();
  }
});

test('wrong password is explained and the form can be used again', async ({page}) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Log in'}).click();
  await expect(page.locator('#error')).toHaveText('Enter a valid email address.');
  await expect(page.getByLabel('Email')).toBeFocused();
  await page.getByLabel('Email').fill('leader@example.com');
  await page.getByLabel('Password', {exact: true}).fill('not the password');
  await page.getByRole('button', {name: 'Log in'}).click();
  await expect(page.locator('#error')).toContainText(/invalid/i);
  await expect(page.getByRole('button', {name: 'Log in'})).toBeEnabled();
});

test('leader can change the join code from the People screen', async ({page}) => {
  await login(page, 'leader');
  await page.route('**/api/auth/team/BROWSE/rotate-code/', (route) => route.fulfill({json: {team_code: 'NEWCODE8'}}));
  await page.getByRole('link', {name: 'People'}).click();
  await expect(page.locator('#join-code')).toHaveText('BROWSE');
  await page.getByRole('button', {name: 'Change code'}).click();
  await page.getByRole('alertdialog').getByRole('button', {name: 'Change code'}).click();
  await expect(page.locator('#join-code')).toHaveText('NEWCODE8');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('user')).team_code)).toBe('NEWCODE8');
});

test('edit form shows hostile text safely and saves additions and removals together', async ({page}) => {
  await login(page, 'leader');
  const hostile = '<img src=x onerror="window.__xss=true">';
  const {id} = await api(page, '/tasks/', 'POST', {title: `${hostile} fixture`, description: hostile, subtasks: [{title: hostile, description: `</textarea>${hostile}`, deadline: '2030-02-01T04:30:00Z'}]});
  await page.evaluate(() => load());
  await page.goto(`/leader-dashboard.html#tasks/${id}`);
  await expect(page.locator('#panel-title')).toHaveText(`${hostile} fixture`);
  await page.getByRole('link', {name: 'Edit', exact: true}).click();
  const form = page.locator('#task-form'), field = (name) => form.locator(`[name=${name}]`);
  await expect(field('title')).toHaveValue(hostile);
  await expect(field('description')).toHaveValue(`</textarea>${hostile}`);
  await expect(field('deadline')).toHaveValue('2030-02-01T10:00');
  await expect(page.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  await form.getByRole('button', {name: 'Remove subtask'}).click();
  await form.getByRole('button', {name: 'Add another subtask'}).click();
  await field('title').fill('Added in browser');
  await field('deadline').fill('2030-02-02T10:00');
  await form.getByRole('button', {name: 'Save changes'}).click();
  await expect(form).toBeHidden();
  const task = await api(page, `/tasks/${id}/`);
  expect(task.subtasks).toHaveLength(1);
  expect(task.subtasks[0].title).toBe('Added in browser');
  expect(task.subtasks[0].deadline).toBe('2030-02-02T04:30:00Z');
});

test('new task: checks, create, quick add, assign, tick and delete', async ({page}) => {
  await login(page, 'leader');
  await page.getByRole('link', {name: 'New task'}).click();
  const form = page.locator('#task-form');
  await expect(page.locator('#form-title')).toBeFocused();
  await form.getByRole('button', {name: 'Create task'}).click();
  await expect(page.locator('#form-error')).toHaveText('Add a task name.');
  await page.getByLabel('Task name', {exact: true}).fill('Made by hand');
  await form.locator('[name=title]').fill('First step');
  await form.getByRole('button', {name: 'Create task'}).click();
  const panel = page.locator('#task-view');
  await expect(panel.getByRole('heading', {name: 'Made by hand'})).toBeVisible();

  await panel.getByLabel('New subtask').fill('Second step');
  await panel.getByRole('button', {name: 'Add', exact: true}).click();
  await expect(panel.getByRole('checkbox')).toHaveCount(2);

  // No one has it yet, so it cannot be done; the tick goes back.
  await panel.getByRole('checkbox', {name: 'First step'}).click();
  await expect(page.locator('#toast')).toContainText('Choose a person');
  await expect(panel.getByRole('checkbox', {name: 'First step'})).not.toBeChecked();
  await panel.getByLabel('Person for First step').selectOption({label: 'Member'});
  await expect.poll(() => page.evaluate(() => allTasks.find((x) => x.title === 'Made by hand').subtasks.filter((x) => x.assigned_to).length)).toBe(1);
  await panel.getByRole('checkbox', {name: 'First step'}).click();
  await expect(panel.getByText('1 of 2 done')).toBeVisible();
  await expect(panel.getByRole('checkbox', {name: 'First step'})).toBeChecked();

  await panel.getByRole('link', {name: 'Edit'}).click();
  await form.getByRole('button', {name: 'Delete task'}).click();
  await page.getByRole('alertdialog').getByRole('button', {name: 'Delete task'}).click();
  await expect(page.locator('#panel')).toBeHidden();
  await expect(page.locator('#task-list')).not.toContainText('Made by hand');
});

test('a refresh keeps typed text, and a clash asks which version stays', async ({page}) => {
  await login(page, 'leader');
  const {id, updated_at} = await api(page, '/tasks/', 'POST', {title: 'Edited twice', subtasks: [{title: 'Keep me'}]});
  await page.evaluate(() => load());
  await page.goto(`/leader-dashboard.html#tasks/${id}/edit`);
  await page.getByLabel('Task name', {exact: true}).fill('My version');
  await api(page, `/tasks/${id}/`, 'PUT', {title: 'Their version', expected_updated_at: updated_at});
  await page.evaluate(() => refresh());
  await expect(page.getByLabel('Task name', {exact: true})).toHaveValue('My version');
  await page.getByRole('button', {name: 'Save changes'}).click();
  const dialog = page.getByRole('dialog', {name: 'You changed this task while you were editing'});
  await expect(dialog.getByRole('group', {name: 'You both renamed this task. Which name stays?'})).toBeVisible();
  await fits(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('#form-error')).toHaveText('Not saved yet. What you typed is still here.');
  await expect(page.getByLabel('Task name', {exact: true})).toHaveValue('My version');
  expect((await api(page, `/tasks/${id}/`)).title).toBe('Their version');
  await page.getByRole('button', {name: 'Save changes'}).click();
  await dialog.getByRole('radio', {name: 'Their version'}).check();
  await dialog.getByRole('button', {name: 'Save both people’s work'}).click();
  await expect(page.locator('#panel-title')).toHaveText('Their version');
});

test('a leader and a member change one task at once and nothing is lost', async ({page, browser}) => {
  await login(page, 'leader');
  const task = await api(page, '/tasks/', 'POST', {title: 'Shared launch', subtasks: ['Copy', 'Photos', 'Test'].map((title) => ({title}))});
  const [copy, photos, check] = task.subtasks.map((x) => x.id);
  await page.evaluate(() => load());
  const member = await browser.newPage();
  await login(member, 'member');
  const save = page.getByRole('button', {name: 'Save changes'}), rows = page.locator('#form-subtasks .fields');

  // Different parts: combined without a question.
  await page.goto(`/leader-dashboard.html#tasks/${task.id}/edit`);
  await page.getByLabel('Task name', {exact: true}).fill('Spring launch');
  await api(member, `/tasks/subtask/${copy}/take/`, 'POST');
  await save.click();
  await expect(page.locator('#toast')).toContainText('Saved, combined with changes by Member');
  let saved = await api(page, `/tasks/${task.id}/`);
  expect([saved.title, saved.subtasks[0].assigned_to_name]).toEqual(['Spring launch', 'Member']);

  // The leader removes work the member has just finished, and renames another subtask.
  await page.getByRole('link', {name: 'Edit', exact: true}).click();
  await rows.nth(1).locator('[name=title]').fill('Pictures');
  await rows.nth(0).getByRole('button', {name: 'Remove subtask'}).click();
  await api(member, `/tasks/subtask/${copy}/progress/`, 'POST', {progress: 'completed'});
  await api(member, `/tasks/subtask/${check}/take/`, 'POST');
  await save.click();
  const dialog = page.getByRole('dialog', {name: 'Member changed this task while you were editing'});
  await expect(dialog).toContainText('Member finished “Copy”');
  await expect(dialog).toContainText('Member took “Test”');
  await expect(dialog).toContainText('You renamed “Photos” to “Pictures”');
  await expect(dialog.getByRole('radio', {name: 'Keep it'})).toBeChecked();
  await dialog.getByRole('button', {name: 'Save both people’s work'}).click();
  await expect(page.locator('#task-view')).toContainText('Pictures');
  saved = await api(page, `/tasks/${task.id}/`);
  expect(saved.subtasks.map((x) => [x.id, x.title, x.progress])).toEqual([[copy, 'Copy', 'completed'], [photos, 'Pictures', 'not_started'], [check, 'Test', 'in_progress']]);

  // Both see the same story, newest first, each with "You" for themselves.
  await page.locator('#history summary').click();
  const story = page.locator('#history-list li');
  await expect(story.first()).toContainText('renamed “Photos” to “Pictures”');
  await expect(story.first()).toContainText('You');
  await expect(story.last()).toContainText('created this task');
  await member.goto(`/member-dashboard.html#team/${task.id}`);
  await member.evaluate(() => load());
  await member.locator('#history summary').click();
  await expect(member.locator('#history-list li').nth(1)).toContainText('took “Test”');
  await expect(member.locator('#history-list li').nth(1)).toContainText('You');
  await member.close();
});

test('adding a subtask to a task someone just changed simply works', async ({page}) => {
  await login(page, 'leader');
  const {id, updated_at} = await api(page, '/tasks/', 'POST', {title: 'Quick add', subtasks: [{title: 'One'}]});
  await page.evaluate(() => load());
  await page.goto(`/leader-dashboard.html#tasks/${id}`);
  await api(page, `/tasks/${id}/`, 'PUT', {title: 'Quicker add', expected_updated_at: updated_at});
  await page.getByLabel('New subtask').fill('Two');
  await page.getByRole('button', {name: 'Add', exact: true}).click();
  await expect(page.locator('#panel-title')).toHaveText('Quicker add');
  await expect(page.locator('#subtasks')).toContainText('Two');
});

test('the demo opens without an account, in both roles and side by side', async ({page, browser}) => {
  await page.goto('/');
  await page.getByRole('button', {name: 'Try as leader'}).click();
  await expect(page).toHaveURL(/leader-dashboard/);
  await ready(page);
  await expect(page.locator('#team-name')).toHaveText('Northside Studio');
  await expect(page.locator('#waiting')).toContainText('Priya Raman');
  await page.setViewportSize({width: 390, height: 844});
  await fits(page);
  const team = await page.evaluate(() => user.team.id);

  const other = await (await browser.newContext()).newPage();
  await other.goto(`/index.html#demo=${team}`);
  await expect(other.getByRole('heading', {name: 'Open the shared demo'})).toBeVisible();
  await other.getByRole('button', {name: 'Try as member'}).click();
  await expect(other).toHaveURL(/member-dashboard/);
  await ready(other);
  expect(await other.evaluate(() => [user.name, user.team.id])).toEqual(['Jonas Weber', team]);
  await other.context().close();

  await page.getByRole('button', {name: 'See it as a member'}).click();
  await expect(page).toHaveURL(/member-dashboard/);
  await ready(page);
  await expect(page.getByRole('button', {name: 'See it as the leader'})).toBeVisible();
  expect(await page.evaluate(() => user.team.id)).toBe(team);

  await page.goto('/index.html#demo=00000000-0000-4000-8000-000000000000');
  await page.getByRole('button', {name: 'Try as leader'}).click();
  await expect(page.locator('#demo-error')).toContainText('This demo has ended');
});

test('after going back from a clash, editing again starts from the newest version', async ({page}) => {
  await login(page, 'leader');
  const {id, updated_at} = await api(page, '/tasks/', 'POST', {title: 'Refused once', subtasks: [{title: 'Keep me'}]});
  await page.evaluate(() => load());
  await page.goto(`/leader-dashboard.html#tasks/${id}/edit`);
  const name = page.getByLabel('Task name', {exact: true}), save = page.getByRole('button', {name: 'Save changes'});
  await name.fill('My version');
  await api(page, `/tasks/${id}/`, 'PUT', {title: 'Newest version', expected_updated_at: updated_at});
  await save.click();
  await page.getByRole('button', {name: 'Back to editing'}).click();
  await page.evaluate(() => load());
  await page.getByRole('button', {name: 'Cancel'}).click();
  await expect(page.locator('#panel-title')).toHaveText('Newest version');
  await page.getByRole('link', {name: 'Edit', exact: true}).click();
  await expect(name).toHaveValue('Newest version');
  await name.fill('Saved at last');
  // A task that has subtasks must keep one, or it could never be completed.
  await page.getByRole('button', {name: 'Remove subtask'}).click();
  await save.click();
  await expect(page.locator('#form-error')).toHaveText('Add at least one subtask.');
  await page.getByRole('button', {name: 'Add another subtask'}).click();
  await page.locator('#form-subtasks [name=title]').fill('Another step');
  await save.click();
  await expect(page.locator('#panel-title')).toHaveText('Saved at last');
});

test('typed text is not lost or moved when another task is opened', async ({page}) => {
  await login(page, 'leader');
  const [a, b] = await page.evaluate(() => allTasks.slice(0, 2).map((x) => x.id));
  await page.goto(`/leader-dashboard.html#tasks/${a}`);
  await page.getByLabel('New subtask').fill('Only for the first task');
  await page.goto(`/leader-dashboard.html#tasks/${b}`);
  await expect(page.getByLabel('New subtask')).toHaveValue('');
  await page.getByRole('link', {name: 'New task'}).click();
  const name = page.getByLabel('Task name', {exact: true}), dialog = page.getByRole('alertdialog', {name: 'Discard what you typed?'});
  await name.fill('Half typed');
  await page.goto(`/leader-dashboard.html#tasks/${b}/edit`);
  await page.evaluate(() => load()); // A refresh must not ask twice.
  await dialog.getByRole('button', {name: 'Cancel'}).click();
  await expect(page).toHaveURL(/#tasks\/new$/);
  await expect(name).toHaveValue('Half typed');
  await page.goto(`/leader-dashboard.html#tasks/${b}/edit`);
  await dialog.getByRole('button', {name: 'Discard'}).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator('#form-heading')).toHaveText('Edit task');
  await expect(name).not.toHaveValue('Half typed');
});

test('the login page and the wrong dashboard leave other tabs signed in', async ({page, context}) => {
  await login(page, 'leader');
  await page.goto('/leader-dashboard.html#tasks/new');
  await page.getByLabel('Task name', {exact: true}).fill('Half typed');
  const other = await context.newPage();
  await other.goto('/');
  await expect(other.locator('#form')).toBeVisible();
  await other.goto('/member-dashboard.html');
  await expect(other).toHaveURL(/leader-dashboard/);
  await ready(other);
  await expect(page.getByLabel('Task name', {exact: true})).toHaveValue('Half typed');
  await expect(page).toHaveURL(/leader-dashboard/);
});

test('a refused logout says so instead of showing the login page', async ({page}) => {
  await login(page, 'leader');
  await page.route('**/api/auth/logout/', (route) => route.fulfill({status: 503, json: {}}));
  await page.locator('#account summary').click();
  await page.getByRole('button', {name: 'Log out'}).click();
  await expect(page.locator('#toast')).toContainText('you are still logged in');
  await page.unroute('**/api/auth/logout/');
  await page.getByRole('button', {name: 'Log out'}).click();
  await expect(page).toHaveURL(/index.html/);
});

test('member keeps equal task titles apart and logout removes credentials', async ({page, browser}) => {
  const leader = await browser.newPage();
  await login(leader, 'leader');
  const id = await memberId(leader);
  for (let index = 0; index < 2; index++) await api(leader, '/tasks/', 'POST', {title: 'Independent Equal Title', subtasks: [{title: `Group ${index}`, assigned_to: id}]});
  await leader.close();
  await login(page, 'member');
  const open = await page.evaluate(async () => (await call(`/tasks/team/${user.team_code}/`)).flatMap((x) => x.subtasks).filter((x) => x.assigned_to === user.id && x.progress !== 'completed').length);
  expect(open).toBeGreaterThan(20);
  await expect(page.locator('#work-list .job')).toHaveCount(open);
  await expect(page.locator('#work-list .job', {hasText: 'Independent Equal Title'})).toHaveCount(2);
  await page.locator('#account summary').click();
  const [logout] = await Promise.all([page.waitForRequest('**/api/auth/logout/'), page.getByRole('button', {name: 'Log out'}).click()]);
  expect((await logout.allHeaders()).cookie).toContain('wizdesk_refresh=');
  await expect(page).toHaveURL(/index.html/);
  expect(await page.evaluate(() => localStorage.getItem('user'))).toBeNull();
});

test('member takes a subtask, starts and finishes work, and can undo', async ({page, browser}) => {
  const leader = await browser.newPage();
  await login(leader, 'leader');
  await api(leader, '/tasks/', 'POST', {title: 'Shared job', subtasks: [{title: 'Free step'}]});
  await leader.close();
  await login(page, 'member');
  await page.getByRole('link', {name: /^Available/}).click();
  // My work offers free subtasks too, so wait until its buttons are gone.
  await expect(page.getByRole('heading', {name: 'Available', level: 1})).toBeVisible();
  await page.getByRole('button', {name: 'Take Free step'}).click();
  await expect(page.locator('#toast')).toContainText('Free step is now yours');
  await expect(page.locator('#free-list')).not.toContainText('Free step');
  await page.getByRole('link', {name: 'My work'}).click();
  await page.getByRole('button', {name: 'Mark done: Free step'}).click();
  await expect(page.locator('#work-list')).not.toContainText('Free step');
  await page.getByRole('button', {name: 'Undo'}).click();
  await expect(page.getByRole('button', {name: 'Mark done: Free step'})).toBeVisible();
  await page.getByRole('button', {name: 'Mark done: Free step'}).click();
  await page.getByRole('button', {name: /^Done/}).click();
  await expect(page.locator('#work-list')).toContainText('Free step');
});

test('dialog keeps keyboard focus and Escape returns it to the trigger', async ({page}) => {
  await login(page, 'leader');
  await page.goto('/leader-dashboard.html#people');
  const button = page.getByRole('button', {name: 'Remove Member'});
  await button.click();
  const dialog = page.getByRole('alertdialog', {name: 'Remove Member?'});
  await expect(dialog.getByRole('button', {name: 'Cancel'})).toBeFocused();
  for (let index = 0; index < 5; index++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body || $('ask').contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
  await expect(page.locator('#people-list')).toContainText('member@example.com');
});

test('people waiting to join or move can be approved and rejected', async ({page}) => {
  await login(page, 'leader');
  const sent = [];
  await page.route('**/pending-requests/', (route) => route.fulfill({json: [{id: 'j1', name: 'Jo Newcomer', email: 'jo@example.com', date_joined: '2030-01-01T00:00:00Z'}]}));
  await page.route('**/transfer/pending/', (route) => route.fulfill({json: [{id: 't1', member_name: 'Sam Mover', current_team_name: 'Old Team', future_team_name: 'Browser Test Team', status: 'PENDING_FUTURE'}]}));
  for (const url of ['**/approve-member/', '**/reject-member/', '**/transfer/t1/process/']) {
    await page.route(url, (route) => {sent.push([new URL(route.request().url()).pathname, route.request().postDataJSON()]); return route.fulfill({json: {}});});
  }
  await page.evaluate(() => load());
  await expect(page.locator('#waiting-count')).toContainText('2');
  await page.getByRole('button', {name: 'Approve Jo Newcomer'}).click();
  await expect(page.locator('#toast')).toContainText('Jo Newcomer is now in the team');
  await page.getByRole('button', {name: 'Reject Sam Mover'}).click();
  await expect(page.locator('#toast')).toContainText('Move rejected');
  expect(sent).toEqual([['/api/auth/approve-member/', {userId: 'j1'}], ['/api/auth/transfer/t1/process/', {action: 'reject'}]]);
});

test('verification link errors are shown and resend remains accessible', async ({page}) => {
  await page.goto('/register-leader.html?uid=bad&token=bad');
  await expect(page).toHaveURL(/register-leader.html$/);
  await expect(page.getByText(/Invalid or expired verification link/)).toBeVisible();
  await page.getByLabel('Email address for verification').fill('unknown@example.com');
  await page.getByRole('button', {name: 'Resend verification email'}).click();
  await expect(page.getByText('If eligible, a verification email will arrive.', {exact: true})).toBeVisible();
});

test('editing completed work preserves its former member assignment', async ({page}) => {
  await login(page, 'leader');
  const original = await page.evaluate(() => allTasks.find((task) => task.title === 'Historical assignment'));
  await page.goto(`/leader-dashboard.html#tasks/${original.id}/edit`);
  const form = page.locator('#task-form');
  await expect(form.getByLabel('Person')).toHaveValue(original.subtasks[0].assigned_to);
  await form.getByLabel('Details (optional)').fill('Unrelated edit preserves history');
  await form.getByRole('button', {name: 'Save changes'}).click();
  await expect(form).toBeHidden();
  const task = await api(page, `/tasks/${original.id}/`);
  expect(task.description).toBe('Unrelated edit preserves history');
  expect(task.subtasks[0].assigned_to).toBe(original.subtasks[0].assigned_to);
  expect(task.subtasks[0].progress).toBe('completed');
  expect(task.status).toBe('completed');
});

test('completed tasks are listed, with or without subtasks', async ({page}) => {
  await login(page, 'leader');
  await api(page, '/tasks/', 'POST', {title: 'Completed without children', status: 'completed'});
  const child = await api(page, '/tasks/', 'POST', {title: 'Completed while the list is open', subtasks: [{title: 'Finish me', assigned_to: await memberId(page)}]});
  await page.goto('/leader-dashboard.html#tasks');
  await page.evaluate(() => load());
  await page.getByRole('button', {name: /^Completed/}).click();
  const row = (title) => page.getByRole('row', {name: title});
  await expect(row('Completed without children')).toContainText('Completed');
  await expect(row('Completed while the list is open')).toHaveCount(0);
  await api(page, `/tasks/subtask/${child.subtasks[0].id}/progress/`, 'POST', {progress: 'completed'});
  await page.evaluate(() => load());
  await expect(row('Completed while the list is open')).toBeVisible();
});

test('light and dark can be switched and the choice is kept', async ({page}) => {
  await login(page, 'leader');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.locator('#account summary').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('#account summary')).toBeFocused();
  await page.locator('#account summary').click();
  await page.getByRole('button', {name: 'Use dark mode'}).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('password recovery request and link handling work without exposing the token in the address bar', async ({page}) => {
  await page.goto('/');
  await page.getByRole('link', {name: 'Forgot your password?'}).click();
  await expect(page).toHaveURL(/reset-password\.html$/);
  await page.getByLabel('Email').fill('unknown@example.com');
  await page.getByRole('button', {name: 'Send reset link'}).click();
  await expect(page.locator('#done-text')).toContainText('If there is an account');
  await page.goto('/index.html');
  await page.goto('/reset-password.html#uid=example&token=private-token');
  await expect(page).toHaveURL(/reset-password\.html$/);
  await page.getByLabel('New password').fill('OceanWaves!2032');
  const [request] = await Promise.all([page.waitForRequest('**/password-reset/confirm/'), page.getByRole('button', {name: 'Save password'}).click()]);
  expect(request.postDataJSON()).toEqual({uid: 'example', token: 'private-token', password: 'OceanWaves!2032'});
  await expect(page.locator('#error')).not.toBeEmpty();
});

test('every screen fits a narrow mobile viewport', async ({page}) => {
  test.setTimeout(60000);
  await page.setViewportSize({width: 390, height: 844});
  for (const url of ['/', '/member-register.html', '/register-leader.html', '/reset-password.html', '/nothing-here']) {
    await page.goto(url);
    await fits(page);
  }
  for (const [role, screens] of [['leader', ['overview', 'tasks', 'tasks/new', 'people', 'performance']], ['member', ['work', 'available', 'team', 'move']]]) {
    await login(page, role);
    const id = await page.evaluate(() => allTasks[0].id);
    for (const screen of [...screens, `${role === 'leader' ? 'tasks' : 'team'}/${id}`]) {
      await page.goto(`/${role}-dashboard.html#${screen}`);
      await ready(page);
      await fits(page);
    }
  }
});

test('refresh keeps the search, filter, sort and keyboard focus', async ({page}) => {
  await login(page, 'leader');
  await page.goto('/leader-dashboard.html#tasks');
  await page.getByLabel('Sort by').first().selectOption('title');
  await page.getByLabel('Search tasks').fill('Browser Task 2');
  const shown = () => page.locator('#task-list tbody th a').allTextContents();
  const before = await shown();
  expect(before.length).toBeGreaterThan(1);
  expect(before).toEqual([...before].sort((a, b) => a.localeCompare(b)));
  const link = page.locator('#task-list tbody th a').first();
  await link.focus();
  await api(page, `/tasks/${(await link.getAttribute('href')).split('/')[1]}/`, 'GET');
  await page.evaluate(() => {drawn = new WeakMap(); return refresh();});
  expect(await shown()).toEqual(before);
  await expect(link).toBeFocused();
});

test('a failed first download offers another try', async ({page}) => {
  await login(page, 'leader');
  await page.route('**/api/tasks/team/**', (route) => route.fulfill({status: 500, json: {}}));
  await page.reload();
  await expect(page.locator('#state')).toContainText('Something went wrong');
  await page.unroute('**/api/tasks/team/**');
  await page.getByRole('button', {name: 'Try again'}).click();
  await expect(page.locator('#figures')).toBeVisible();
});

test('member refresh downloads each list once and follows a changed join code', async ({page}) => {
  await login(page, 'member');
  const paths = [];
  page.on('request', (request) => {const url = new URL(request.url()); if (url.pathname.startsWith('/api/')) paths.push(url.pathname + url.search);});
  await page.evaluate(() => refresh());
  expect(paths.length).toBeGreaterThan(2);
  expect(new Set(paths).size).toBe(paths.length);
  paths.length = 0;
  await page.route('**/api/auth/me/', async (route) => {
    const response = await route.fetch();
    await route.fulfill({response, json: {...await response.json(), team_code: 'NEWCODE8'}});
  });
  await page.evaluate(() => refresh().catch(() => {}));
  expect(paths.some((path) => path.startsWith('/api/tasks/team/NEWCODE8/'))).toBe(true);
});

test('member asks to move with an upper-case code', async ({page}) => {
  await login(page, 'member');
  await page.locator('#account summary').click();
  await page.getByRole('link', {name: 'Move to another team'}).click();
  await page.getByRole('button', {name: 'Ask to move'}).click();
  await expect(page.locator('#move-error')).toHaveText('Enter the team code.');
  await page.route('**/transfer/request/', (route) => route.fulfill({status: 201, json: {}}));
  await page.getByLabel('Code of the team you want to join').fill('other1');
  const [request] = await Promise.all([page.waitForRequest('**/transfer/request/'), page.getByRole('button', {name: 'Ask to move'}).click()]);
  expect(request.postDataJSON()).toEqual({future_team_code: 'OTHER1'});
  await expect(page.locator('#toast')).toContainText('Request sent');
});

test('both sign-up pages send their own fields', async ({page}) => {
  for (const [url, label, value, button, endpoint, extra] of [
    ['/register-leader.html', 'Team name', 'New Team', 'Create team', 'send-verification', {teamName: 'New Team'}],
    ['/member-register.html', 'Team code', 'browse', 'Ask to join', 'send-member-verification', {teamCode: 'BROWSE'}],
  ]) {
    await page.route(`**/api/auth/${endpoint}/`, (route) => route.fulfill({status: 202, json: {verificationSkipped: true}}));
    await page.goto(url);
    await page.getByLabel(label).fill(value);
    await page.getByLabel('Full name').fill('New Person');
    await page.getByLabel('Email', {exact: true}).fill('new-person@example.com');
    await page.getByLabel('Password', {exact: true}).fill('short');
    await page.getByRole('button', {name: button}).click();
    await expect(page.locator('#error')).toContainText('at least 8 characters');
    await page.getByLabel('Password', {exact: true}).fill('OceanWaves!2031');
    const [request] = await Promise.all([page.waitForRequest(`**/api/auth/${endpoint}/`), page.getByRole('button', {name: button}).click()]);
    expect(request.postDataJSON()).toEqual({name: 'New Person', email: 'new-person@example.com', password: 'OceanWaves!2031', ...extra});
    await expect(page.locator('#done-title')).toHaveText('Request received');
    await page.unroute(`**/api/auth/${endpoint}/`);
    await page.route(`**/api/auth/${endpoint}/`, (route) => route.fulfill({status: 202, json: {}}));
    await page.goto(url);
    await page.getByLabel(label).fill(value);
    await page.getByLabel('Full name').fill('New Person');
    await page.getByLabel('Email', {exact: true}).fill('new-person@example.com');
    await page.getByLabel('Password', {exact: true}).fill('OceanWaves!2031');
    await page.getByRole('button', {name: button}).click();
    // Someone who confirmed the address earlier gets no email.
    await expect(page.locator('#done-text')).toContainText(url.includes('member') ? 'just wait for your team leader' : 'Open it to finish signing up.');
  }
});
