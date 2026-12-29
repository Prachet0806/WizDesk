const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../../frontend/js/api.js'), 'utf8');

test('task lists follow subtask progress, including stale status fields', () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, `../../frontend/js/${name}.js`), 'utf8');
  const noop = () => {};
  const context = vm.createContext({window: {addEventListener: noop}, document: {addEventListener: noop}});
  vm.runInContext(read('desk'), context);
  vm.runInContext(read('leader-dashboard').match(/^const rate = .*$/m)[0], context);
  const run = (code, task) => {context.task = task; return vm.runInContext(code, context);};
  const finished = {status: 'active', subtasks: [{status: 'taken', progress: 'completed'}]};
  const unfinished = {status: 'active', subtasks: [{status: 'completed', progress: 'testing', assigned_to: 'a'}]};
  assert.equal(run('taskStatus(task)[0]', finished), 'Completed');
  assert.equal(run('taskStatus(task)[0]', {...finished, status: 'archived'}), 'Archived');
  assert.equal(run('taskStatus(task)[0]', {status: 'completed', subtasks: []}), 'Completed');
  assert.equal(run('taskStatus(task)[0]', unfinished), 'In progress');
  assert.equal(run('share(task)', unfinished), 0);
  assert.equal(run('taskStatus(task)[0]', {status: 'active', subtasks: [{progress: 'assigned', assigned_to: 'a', deadline: '2020-01-01T00:00:00Z'}]}), 'Overdue');
  assert.equal(run('taskStatus(task)[0]', {status: 'active', subtasks: [{progress: 'not_started', assigned_to: null}]}), 'Available');
  assert.equal(run('rate(199, 200)'), 99);
  assert.equal(run('rate(200, 200)'), 100);
  assert.equal(run('rate(0, 0)'), 0);
  assert.equal(run('html`<b title="${task}">${[task]}</b>${false}`.text', `<i>"'&`), '<b title="&#60;i&#62;&#34;&#39;&#38;">&#60;i&#62;&#34;&#39;&#38;</b>');
});

test('history says each kind of change in words', () => {
  const noop = () => {};
  const context = vm.createContext({window: {addEventListener: noop}, document: {addEventListener: noop}});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/js/desk.js'), 'utf8'), context);
  const say = (change, action) => {Object.assign(context, {change, action}); return vm.runInContext('sentence(change, action)', context);};
  const subtask = 'Copy';
  assert.equal(say({what: 'title', to: 'New'}), 'renamed this task to “New”');
  assert.equal(say({what: 'assigned_to', subtask, to: 'Mia'}, 'subtask.claimed'), 'took “Copy”');
  assert.equal(say({what: 'assigned_to', subtask, to: 'Mia'}), 'gave “Copy” to Mia');
  assert.equal(say({what: 'assigned_to', subtask, from: 'Mia', to: null}), 'took Mia off “Copy”');
  assert.equal(say({what: 'progress', subtask, from: 'in_progress', to: 'completed'}), 'finished “Copy”');
  assert.equal(say({what: 'progress', subtask, from: 'completed', to: 'in_progress'}), 'reopened “Copy”');
  assert.equal(say({what: 'progress', subtask, from: 'testing', to: 'assigned'}), 'set “Copy” back to not started');
  assert.equal(say({what: 'deadline', subtask, to: null}), 'removed the due date of “Copy”');
  assert.equal(say({what: 'status', from: 'active', to: 'archived'}), 'archived this task');
});

function client(fetch) {
  const data = new Map([['token', 'old-access'], ['refresh', 'old-refresh'], ['user', '{}'], ['wizdesk-theme', 'dark']]);
  const timers = new Map(); let id = 0;
  const redirects = [];
  const localStorage = {getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key)};
  const location = {origin: 'http://localhost', pathname: '/leader-dashboard.html', assign: url => redirects.push(url)};
  const document = {visibilityState: 'visible', cookie: 'csrftoken=csrf-test'};
  const window = {fetch, addEventListener() {}};
  const context = {window, localStorage, location, document, navigator: {}, Request, Response, Headers, URL, AbortSignal,
    setTimeout: (fn, delay) => {const timer = ++id; timers.set(timer, {fn: async () => {timers.delete(timer); await fn();}, delay}); return timer;}, clearTimeout: timer => timers.delete(timer)};
  vm.runInNewContext(source, context);
  return {api: window.WizDeskAPI, fetch: window.fetch, data, timers, document, redirects};
}
const json = (value, status = 200) => new Response(JSON.stringify(value), {status, headers: {'Content-Type': 'application/json'}});

test('simultaneous 401s share cookie refresh without exposing tokens to JavaScript', async () => {
  let refreshes = 0; let refreshed = false;
  const app = client(async (url, options) => {
    if (url.includes('token/refresh')) {refreshes++; await new Promise(resolve => setImmediate(resolve)); refreshed = true; return json({refreshed: true});}
    return refreshed ? json({ok: true}) : json({}, 401);
  });
  const responses = await Promise.all([app.fetch('/api/tasks/'), app.fetch('/api/auth/me/')]);
  assert.ok(responses.every(response => response.ok));
  assert.equal(refreshes, 1);
  assert.equal(app.data.get('refresh'), undefined);
  assert.equal(app.data.get('token'), undefined);
});

test('successive expiry cycles refresh using the HttpOnly cookie', async () => {
  let refreshes = 0; let expired = true;
  const app = client(async (url, options) => {
    if (url.includes('token/refresh')) {
      refreshes++; expired = false;
      return json({refreshed: true});
    }
    return expired ? json({}, 401) : json({});
  });
  await app.fetch('/api/tasks/');
  expired = true;
  await app.fetch('/api/tasks/');
  assert.equal(refreshes, 2);
});

test('failed refresh rejects every waiting request and clears only session keys', async () => {
  const app = client(async () => {await new Promise(resolve => setImmediate(resolve)); return json({}, 401);});
  const settled = await Promise.allSettled([app.fetch('/api/tasks/'), app.fetch('/api/auth/me/')]);
  assert.ok(settled.every(result => result.status === 'rejected'));
  assert.equal(app.data.get('token'), undefined);
  assert.equal(app.data.get('refresh'), undefined);
  assert.equal(app.data.get('user'), undefined);
  assert.equal(app.data.get('wizdesk-theme'), 'dark');
});

test('temporary refresh failure retains the session for retry', async () => {
  const app = client(async url => json({}, url.includes('refresh') ? 503 : 401));
  await assert.rejects(app.fetch('/api/tasks/'), /retry/);
  assert.equal(app.data.get('user'), '{}');
});

test('public authentication requests and external URLs do not receive session headers', async () => {
  const seen = [];
  const app = client(async (url, options) => {seen.push(options?.headers?.get?.('Authorization')); return json({}, 401);});
  assert.equal((await app.fetch('/api/auth/login/', {method: 'POST'})).status, 401);
  await app.fetch('https://example.com/data');
  assert.deepEqual(seen, [null, undefined]);
});

test('pagination follows every same-origin page and rejects external next links', async () => {
  const app = client(async url => String(url).includes('page=2') ? json({results: [2], next: null}) : json({results: [1], next: '/api/tasks/?page=2'}));
  assert.deepEqual(Array.from(await (await app.fetch('/api/tasks/')).json()), [1, 2]);
  const bad = client(async () => json({results: [1], next: 'https://example.com/api/tasks/'}));
  await assert.rejects((await bad.fetch('/api/tasks/')).json(), /pagination/);
});

test('logout clears the local session and prevents a late cookie refresh from restoring it', async () => {
  let completeRefresh; let logoutCalled = false;
  const app = client(async (url, options) => {
    if (url.includes('token/refresh')) return new Promise(resolve => {completeRefresh = resolve;});
    if (url.includes('logout')) {logoutCalled = true; return new Response(null, {status: 204});}
    return json({}, 401);
  });
  const pending = app.fetch('/api/tasks/');
  await new Promise(resolve => setImmediate(resolve));
  await app.api.logout();
  completeRefresh(json({refreshed: true}));
  await assert.rejects(pending, /session changed/i);
  assert.equal(logoutCalled, true);
  assert.equal(app.data.get('token'), undefined);
});

test('a late refresh response cannot clear or overwrite a newer login', async () => {
  let completeRefresh;
  const app = client(async url => url.includes('token/refresh')
    ? new Promise(resolve => {completeRefresh = resolve;}) : json({}, 401));
  const pending = app.fetch('/api/tasks/');
  await new Promise(resolve => setImmediate(resolve));
  app.data.set('user', '{"id":"new-user"}');
  completeRefresh(json({refreshed: true}));
  await assert.rejects(pending, /session changed/i);
  assert.equal(app.data.get('user'), '{"id":"new-user"}');
  assert.deepEqual(app.redirects, []);
});

test('an expired refresh token from an old session cannot redirect a newer login', async () => {
  let completeRefresh;
  const app = client(async url => url.includes('token/refresh')
    ? new Promise(resolve => {completeRefresh = resolve;}) : json({}, 401));
  const pending = app.fetch('/api/tasks/');
  await new Promise(resolve => setImmediate(resolve));
  app.data.set('user', '{"id":"new-user"}');
  completeRefresh(json({}, 401));
  await assert.rejects(pending, /session changed/i);
  assert.deepEqual(app.redirects, []);
});

test('a 401 from an old request cannot expire a replacement session', async () => {
  let respond;
  const app = client(async () => new Promise(resolve => {respond = resolve;}));
  const pending = app.fetch('/api/tasks/');
  await new Promise(resolve => setImmediate(resolve));
  app.data.set('user', '{"id":"new-user"}');
  respond(json({}, 401));
  await assert.rejects(pending, /session changed/i);
  assert.deepEqual(app.redirects, []);
});

test('polling waits for completion, skips hidden tabs and backs off on failure', async () => {
  const app = client(async () => app.ok ? new Response(null, {status: 204}) : json({}, 429));
  let calls = 0, finish;
  app.api.poll(async () => {calls++; await new Promise(resolve => {finish = resolve;}); await app.fetch('/api/tasks/');});
  const [{fn, delay}] = app.timers.values();
  assert.equal(delay, 60000);
  const ticking = fn();
  assert.equal(app.timers.size, 0);
  finish(); await ticking;
  assert.equal([...app.timers.values()][0].delay, 120000);
  app.document.visibilityState = 'hidden';
  await [...app.timers.values()][0].fn();
  assert.equal(calls, 1);
  await assert.rejects(app.api.logout(), /still logged in/);
  assert.equal(app.data.get('user'), '{}');
  assert.deepEqual(app.redirects, []);
  app.ok = true;
  await app.api.logout();
  assert.equal(app.timers.size, 0);
});

test('datetime-local round trips preserve seconds and unchanged milliseconds in a non-UTC timezone', () => {
  const app = client(async () => json({}));
  const value = '2030-02-01T04:30:45.123Z';
  const local = app.api.toLocalInput(value);
  assert.match(local, /:45$/);
  assert.equal(app.api.toUTC(local, value), value);
  assert.equal(app.api.toUTC(local.slice(0, -2) + '46', value), '2030-02-01T04:30:46.000Z');
  const minuteValue = '2030-02-01T04:30:00.789Z';
  const minuteLocal = app.api.toLocalInput(minuteValue);
  assert.equal(app.api.toUTC(minuteLocal.slice(0, 16), minuteValue), minuteValue);
  assert.equal(app.api.toUTC(minuteLocal.slice(0, 16) + ':01', minuteValue), '2030-02-01T04:30:01.000Z');
});

test('polling grows its interval with request/page count', async () => {
  const app = client(async () => json({}));
  app.api.poll(async () => {for (let index = 0; index < 10; index++) await app.fetch('/api/tasks/');});
  await [...app.timers.values()][0].fn();
  assert.equal([...app.timers.values()][0].delay, 72000);
});

test('all frontend scripts parse and every template asset points to an existing file', () => {
  const root = path.join(__dirname, '../../frontend');
  for (const file of fs.readdirSync(path.join(root, 'js'))) {
    if (file.endsWith('.js')) new vm.Script(fs.readFileSync(path.join(root, 'js', file), 'utf8'), {filename: file});
  }
  for (const file of fs.readdirSync(root).filter(file => file.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(root, file), 'utf8');
    for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) new vm.Script(match[1], {filename: file});
    for (const match of html.matchAll(/{% static '([^']+)' %}/g)) assert.ok(fs.existsSync(path.join(root, match[1])), `${file}: ${match[1]}`);
  }
});

test('every control on the dashboards has an action, and none uses inline scripts', () => {
  const root = path.join(__dirname, '../../frontend');
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  for (const role of ['leader', 'member']) {
    const source = ['desk.html', `${role}-dashboard.html`, 'js/desk.js', `js/${role}-dashboard.js`].map(read).join('\n');
    const used = new Set([...source.matchAll(/data-do="(\w+)"/g)].map((match) => match[1]));
    assert.ok(used.size > 8, `${role}: expected dashboard controls`);
    for (const name of used) assert.match(source, new RegExp(`^  (async )?${name}[(:,]`, 'm'), `${role}: ${name} has no action`);
    assert.doesNotMatch(source, /\son(click|change|submit|input|key\w+)\s*=/);
  }
});
