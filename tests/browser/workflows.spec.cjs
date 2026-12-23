const {test, expect} = require('@playwright/test');

async function login(page, role) {
  await page.goto('/');
  if (role === 'member') await page.locator('#tab-member').click();
  await page.locator(`#${role}Email`).fill(`${role}@example.com`);
  await page.locator(`#${role}Password`).fill('OceanWaves!2031');
  await page.locator(`#${role}LoginForm button[type=submit]`).click();
  await expect(page).toHaveURL(new RegExp(`${role}-dashboard`));
  await expect(page.locator('#teamCodeDisplay')).toHaveText('BROWSE');
}

test('leader dashboard loads all pages and slash aliases resolve assets', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await login(page, 'leader');
  await expect.poll(() => page.evaluate(() => allTasks.length)).toBeGreaterThanOrEqual(25);
  await page.goto('/leader-dashboard/');
  await expect(page.locator('#teamCodeDisplay')).toHaveText('BROWSE');
  await expect.poll(() => page.evaluate(() => allTasks.length)).toBeGreaterThanOrEqual(25);
  expect(errors).toEqual([]);
});

test('leader can rotate the join code from the members screen', async ({page}) => {
  await login(page, 'leader');
  await page.route('**/api/auth/team/BROWSE/rotate-code/', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({team_code: 'NEWCODE8'})
  }));
  await page.locator('[data-tab="members"]').click();
  await page.locator('#rotateTeamCodeBtn').click();
  await expect(page.locator('#confirmModal')).toBeVisible();
  await page.locator('#confirmProceedBtn').click();
  await expect(page.locator('#teamCodeDisplay')).toHaveText('NEWCODE8');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('user')).team_code)).toBe('NEWCODE8');
});

test('edit modal renders hostile text safely and saves additions and removals together', async ({page}) => {
  await login(page, 'leader');
  await expect.poll(() => page.evaluate(() => allTasks.length)).toBeGreaterThanOrEqual(25);
  const id = await page.evaluate(async () => {
    const response = await fetch('/api/tasks/', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({
      title: 'Hostile editor fixture', subtasks: [{title: '<img src=x onerror="window.__xss=true">',
        description: '</textarea><img src=x onerror="window.__xss=true">', deadline: '2030-02-01T04:30:00Z'}]
    })});
    return (await response.json()).id;
  });
  await page.evaluate(taskId => editTask(taskId), id);
  const modal = page.locator('#editTaskModal');
  await expect(modal).toBeVisible();
  await expect(modal).toHaveAttribute('role', 'dialog');
  await expect(modal.locator('.edit-subtask-input')).toHaveValue('<img src=x onerror="window.__xss=true">');
  await expect(modal.locator('.edit-subtask-desc')).toHaveValue('</textarea><img src=x onerror="window.__xss=true">');
  await expect(modal.locator('.edit-subtask-deadline')).toHaveValue('2030-02-01T10:00');
  await expect(modal.locator('img')).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  await modal.getByRole('button', {name: 'Remove', exact: true}).click();
  await modal.getByRole('button', {name: 'Add subtask', exact: true}).click();
  await modal.getByLabel('Subtask title', {exact: true}).fill('Added in browser');
  await modal.getByLabel('Subtask deadline', {exact: true}).fill('2030-02-02T10:00');
  await modal.getByRole('button', {name: 'Update Task', exact: true}).click();
  await expect(modal).toBeHidden();
  const task = await page.evaluate(async taskId => (await fetch(`/api/tasks/${taskId}/`)).json(), id);
  expect(task.subtasks).toHaveLength(1);
  expect(task.subtasks[0].title).toBe('Added in browser');
  expect(task.subtasks[0].deadline).toBe('2030-02-02T04:30:00Z');
});

test('member groups equal task titles separately and logout removes credentials', async ({page, request}) => {
  await login(page, 'member');
  const memberId = await page.evaluate(() => JSON.parse(localStorage.getItem('user')).id);
  await request.get('/api/auth/csrf/');
  const csrf = (await request.storageState()).cookies.find(cookie => cookie.name === 'csrftoken').value;
  const leaderLogin = await request.post('/api/auth/login/', {
    headers: {'X-CSRFToken': csrf},
    data: {email: 'leader@example.com', password: 'OceanWaves!2031'}
  });
  expect(leaderLogin.ok()).toBe(true);
  const headers = {'X-CSRFToken': csrf};
  for (let index = 0; index < 2; index++) {
    const response = await request.post('/api/tasks/', {headers, data: {title: 'Independent Equal Title', subtasks: [{title: `Group ${index}`, assigned_to: memberId}]}});
    expect(response.status()).toBe(201);
  }
  const assigned = await (await request.get(`/api/tasks/user/${memberId}/subtasks/`, {headers})).json();
  await page.locator('[data-tab="assigned-tasks"]').click();
  await expect(page.locator('#assignedTasksList .task-card')).toHaveCount(assigned.count);
  await expect(page.locator('#assignedTasksList .task-title', {hasText: 'Independent Equal Title'})).toHaveCount(2);
  await page.locator('#logoutBtn').click();
  await expect(page.locator('#confirmationModal')).toBeVisible();
  const [logout] = await Promise.all([
    page.waitForRequest('**/api/auth/logout/'),
    page.locator('#confirmAction').click()
  ]);
  expect((await logout.allHeaders()).cookie).toContain('wizdesk_refresh=');
  await expect(page).toHaveURL(/index.html/);
  expect(await page.evaluate(() => localStorage.getItem('user'))).toBeNull();
});

test('dialog traps keyboard focus and Escape returns focus to the trigger', async ({page}) => {
  await login(page, 'leader');
  const button = page.locator('#logoutBtn');
  await button.click();
  const dialog = page.getByRole('dialog', {name: 'Confirm Logout'});
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator('#confirmLogout')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(button).toBeFocused();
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
  await expect.poll(() => page.evaluate(() => allTasks.length)).toBeGreaterThanOrEqual(25);
  const original = await page.evaluate(() => allTasks.find(task => task.title === 'Historical assignment'));
  await page.evaluate(id => editTask(id), original.id);
  const modal = page.locator('#editTaskModal');
  await expect(modal).toBeVisible();
  await expect(modal.getByLabel('Assignee')).toHaveValue(original.subtasks[0].assigned_to);
  await modal.locator('#editTaskDescription').fill('Unrelated edit preserves history');
  await modal.getByRole('button', {name: 'Update Task', exact: true}).click();
  await expect(modal).toBeHidden();
  const task = await page.evaluate(async id => (await fetch(`/api/tasks/${id}/`)).json(), original.id);
  expect(task.subtasks[0].assigned_to).toBe(original.subtasks[0].assigned_to);
  expect(task.subtasks[0].progress).toBe('completed');
  expect(task.status).toBe('completed');
});

test('leader sees completed parent tasks with no subtasks in management and Completed', async ({page}) => {
  await login(page, 'leader');
  const task = await page.evaluate(async () => {
    const response = await fetch('/api/tasks/', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({
      title: 'Completed without children regression', status: 'completed'
    })});
    return response.json();
  });
  expect(task.status).toBe('completed');
  expect(task.subtasks).toHaveLength(0);
  await page.evaluate(() => loadTeamData());
  await page.evaluate(() => showTab('tasks'));
  const managementCard = page.locator('#allTasksManagement .task-card', {hasText: 'Completed without children regression'});
  await expect(managementCard).toContainText('Completed');
  await expect(managementCard.locator('.progress')).toHaveAttribute('style', /100%/);
  await page.evaluate(() => showTab('completed-tasks'));
  await expect(page.locator('#completedTasksList .task-card', {hasText: 'Completed without children regression'})).toBeVisible();

  const childTask = await page.evaluate(async () => {
    const membersResponse = await fetch('/api/auth/team/BROWSE/all-members/');
    const payload = await membersResponse.json();
    const members = (Array.isArray(payload) ? payload : payload.results).filter(member => member.role === 'MEMBER');
    if (!membersResponse.ok || !Array.isArray(members) || members.length === 0) {
      throw new Error('Expected an approved team member in browser fixtures');
    }
    const response = await fetch('/api/tasks/', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({
      title: 'Completed while tab stays open', subtasks: [{title: 'Finish me', assigned_to: members[0].id}]
    })});
    return response.json();
  });
  await expect(page.locator('#completedTasksList .task-card', {hasText: 'Completed while tab stays open'})).toHaveCount(0);
  const completion = await page.evaluate(async id => {
    const response = await fetch(`/api/tasks/subtask/${id}/progress/`, {
      method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({progress: 'completed'})
    });
    return {ok: response.ok, status: response.status, body: await response.json().catch(() => null)};
  }, childTask.subtasks[0].id);
  expect(completion.ok, JSON.stringify(completion)).toBeTruthy();
  await page.evaluate(() => loadTeamData());
  await expect(page.locator('#completedTasksList .task-card', {hasText: 'Completed while tab stays open'})).toBeVisible();
});

test('leader dashboard controls remain wired to their actions', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await login(page, 'leader');
  await expect.poll(() => page.evaluate(() => allTasks.length)).toBeGreaterThanOrEqual(25);

  const originalTheme = await page.locator('html').getAttribute('data-theme');
  await page.locator('#themeToggle').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', originalTheme);
  await page.locator('#sidebarToggle').click();
  await expect(page.locator('body')).toHaveClass(/sidebar-collapsed/);
  await page.locator('#sidebarToggle').click();

  await page.locator('#notifBell').click();
  await expect(page.locator('#notifDropdown')).toHaveAttribute('aria-hidden', 'false');
  await page.locator('.notification-clear').click();
  await page.locator('.action-card[onclick*="showCreateTaskModal"]').click();
  await expect(page.locator('#createTaskModal')).toBeVisible();
  await page.locator('#createTaskModal .close').click();

  await page.locator('[data-tab="tasks"]').click();
  await expect(page.locator('#allTasksManagement .task-card').first()).toBeVisible();
  await page.locator('#taskSearchInput').fill('Browser Task 2x');
  await page.locator('#taskSearchInput').press('Backspace');
  await expect(page.locator('#allTasksManagement .task-card:visible').first()).toBeVisible();
  await page.locator('#taskSearchInput').fill('');
  await page.locator('#taskSearchInput').press('Backspace');
  await page.locator('#allTasksManagement .task-card:visible').first().click();
  await expect(page.locator('#taskDetailModal')).toBeVisible();
  await page.locator('#taskDetailModal .close').click();

  await page.locator('[data-tab="members"]').click();
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('#membersList .member-actions button').first().click();
  expect(errors).toEqual([]);
});

test('member dashboard controls remain wired to their actions', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await login(page, 'member');

  const originalTheme = await page.locator('html').getAttribute('data-theme');
  await page.locator('#themeToggle').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', originalTheme);
  await page.locator('#sidebarToggle').click();
  await expect(page.locator('body')).toHaveClass(/sidebar-collapsed/);
  await page.locator('#sidebarToggle').click();
  await page.locator('#notifBell').click();
  await expect(page.locator('#notifDropdown')).toHaveAttribute('aria-hidden', 'false');
  await page.locator('.notification-clear').click();

  await page.locator('[data-tab="assigned-tasks"]').click();
  await expect(page.locator('#assignedTasksList .task-card').first()).toBeVisible();
  const search = page.locator('input[onkeyup*="assignedTasksList"]');
  await search.fill('Browser Task 2x');
  await search.press('Backspace');
  await expect(page.locator('#assignedTasksList .task-card:visible').first()).toBeVisible();
  await search.fill('');
  await search.press('Backspace');
  await page.locator('#assignedTasksList .btn-outline').first().click();
  await expect(page.locator('#taskDetailsModal')).toBeVisible();
  await page.locator('#taskDetailsModal .close').click();
  await page.locator('#assignedTasksList .btn-warning').first().click();
  await expect(page.locator('#confirmationModal')).toBeVisible();
  await page.locator('#confirmCancel').click();

  await page.locator('[data-tab="team-transfer"]').click();
  await page.locator('#requestTransferBtn').click();
  await expect(page.getByText('Please enter a team code')).toBeVisible();
  expect(errors).toEqual([]);
});

test('password recovery request and link handling work without exposing the token in the address bar', async ({page}) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('link', {name: 'Forgot your password?'}).click();
  await expect(page).toHaveURL(/reset-password\.html$/);
  await page.locator('#reset-email').fill('unknown@example.com');
  await page.getByRole('button', {name: 'Send reset link'}).click();
  await expect(page.locator('#reset-message')).toContainText('If the account exists');
  await page.goto('/reset-password.html#uid=example&token=private-token');
  await page.reload();
  await expect(page.locator('#confirm-form')).toBeVisible();
  await expect(page).toHaveURL(/reset-password\.html$/);
  expect(errors).toEqual([]);
});

test('login and task dashboards fit a narrow mobile viewport', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto('/');
  await expect(page.locator('#leaderLoginForm')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await login(page, 'leader');
  await expect(page.locator('#sidebarToggle')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.locator('#sidebarToggle').click();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.evaluate(() => localStorage.clear());
  await login(page, 'member');
  await expect(page.locator('#sidebarToggle')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('leader keeps assignee choices, sort, search and notifications', async ({page}) => {
  await login(page, 'leader');
  await expect.poll(() => page.evaluate(() => allTasks.length)).toBeGreaterThanOrEqual(25);
  const [first, second] = await page.evaluate(() => {
    const people = [teamMembers.find(member => member.role === 'MEMBER'), {id: 'other', name: 'Other', email: 'other@example.com', role: 'MEMBER'}];
    teamMembers.push(people[1]);
    showCreateTaskModal();
    toggleAssignment();
    toggleMemberSelection(people[0].id, true);
    return people.map(member => member.id);
  });
  const assignee = page.locator('#createTaskModal .assignee-select').first();
  await assignee.selectOption(first);
  await page.evaluate(id => toggleMemberSelection(id, true), second);
  await expect(assignee).toHaveValue(first);
  await page.evaluate(id => toggleMemberSelection(id, false), first);
  await expect(assignee).toHaveValue('');
  await page.locator('#createTaskModal .close').click();

  await page.locator('[data-tab="tasks"]').click();
  await page.locator('#taskSortSelect').selectOption('oldest');
  await page.locator('#taskSearchInput').fill('Browser Task 2');
  await page.locator('#taskSearchInput').press('End');
  const shown = () => page.locator('#allTasksManagement .task-card:visible .task-title').allTextContents();
  const before = await shown();
  expect(before.length).toBeGreaterThan(1);
  await page.evaluate(() => loadTeamData());
  expect(await shown()).toEqual(before);

  await page.evaluate(() => showToastNotification('Kept', 'after reload', 'request'));
  await page.reload();
  await expect(page.locator('#notifList')).toContainText('after reload');
});

test('member refresh downloads each list once and follows a rotated join code', async ({page}) => {
  await login(page, 'member');
  await expect.poll(() => page.evaluate(() => isInitialLoad)).toBe(false);
  const paths = [];
  page.on('request', request => {const url = new URL(request.url()); if (url.pathname.startsWith('/api/')) paths.push(url.pathname + url.search);});
  await page.evaluate(() => forceRefreshAllTabs());
  expect(paths.length).toBeGreaterThan(2);
  expect(new Set(paths).size).toBe(paths.length);

  await page.route('**/api/auth/me/', async route => {
    const response = await route.fetch();
    await route.fulfill({response, json: {...await response.json(), team_code: 'NEWCODE8'}});
  });
  await page.evaluate(() => refreshCurrentUser('member'));
  await expect(page.locator('#teamCodeDisplay')).toHaveText('NEWCODE8');
  expect(await page.evaluate(() => currentUser.team_code)).toBe('NEWCODE8');
});

test('both sign-up pages send their own fields', async ({page}) => {
  for (const [url, role, extra, value, endpoint, key] of [
    ['/register-leader.html', 'leader', '#teamName', 'New Team', 'send-verification', 'teamName'],
    ['/member-register.html', 'member', '#memberTeamCode', 'browse', 'send-member-verification', 'teamCode']
  ]) {
    await page.route(`**/api/auth/${endpoint}/`, route => route.fulfill({status: 202, contentType: 'application/json', body: JSON.stringify({verificationSkipped: true})}));
    await page.goto(url);
    const button = page.locator('.form-card form button');
    await expect(button).toBeDisabled();
    await page.locator(`#${role}Name`).fill('New Person');
    await page.locator(`#${role}Email`).fill('new-person@example.com');
    await page.locator(`#${role}Password`).fill('OceanWaves!2031');
    await page.locator('#confirmPassword').fill('OceanWaves!2031');
    await page.locator(extra).fill(value);
    const [request] = await Promise.all([page.waitForRequest(`**/api/auth/${endpoint}/`), button.click()]);
    expect(request.postDataJSON()).toEqual({
      name: 'New Person', email: 'new-person@example.com', password: 'OceanWaves!2031', [key]: role === 'member' ? 'BROWSE' : value
    });
    await expect(page.locator('#successMessage')).toBeVisible();
  }
});
