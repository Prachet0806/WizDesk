/* What the leader and member screens share. Load before leader-dashboard.js or
   member-dashboard.js, which define `screens`, `draw()` and `load()` and then call boot(). */
'use strict';
const $ = (id) => document.getElementById(id);

/* ---- Safe HTML: html`` escapes every value that did not come from html`` itself. ---- */
class Html {constructor(text) {this.text = text;}}
const escapeHtml = (value) => String(value).replace(/[&<>"'`]/g, (char) => `&#${char.charCodeAt(0)};`);
const piece = (value) => Array.isArray(value) ? value.map(piece).join('')
  : value instanceof Html ? value.text
  : value === false || value === null || value === undefined ? '' : escapeHtml(value);
const html = (parts, ...values) => new Html(parts.reduce((text, part, i) => text + piece(values[i - 1]) + part));

let drawn = new WeakMap();
const nameOf = (el) => [el.dataset.do, el.dataset.id, el.getAttribute('href')].join(' ');
// Skips unchanged content, and keeps keyboard focus when the content is replaced.
function fill(el, content) {
  const text = piece(content);
  if (drawn.get(el) === text) return;
  const active = el.contains(document.activeElement) && document.activeElement;
  drawn.set(el, text);
  el.innerHTML = text;
  if (active) ([...el.querySelectorAll('[data-do], a')].find((x) => nameOf(x) === nameOf(active)) || title()).focus({preventScroll: true});
}
const title = () => $('panel').hidden ? $('heading') : $('panel-title');

/* ---- Task rules ---- */
const isDone = (subtask) => subtask.progress === 'completed';
const isStarted = (subtask) => ['in_progress', 'testing'].includes(subtask.progress);
const isLate = (subtask) => !isDone(subtask) && !!subtask.deadline && new Date(subtask.deadline) < new Date();
// Progress decides, as on the server. A task without subtasks keeps its own status.
const isComplete = (task) => task.subtasks.length ? task.subtasks.every(isDone) : task.status === 'completed';
const isOver = (task) => task.status === 'archived' || isComplete(task);
const byDue = (a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999');
const openSubtasks = (tasks) => tasks.filter((task) => !isOver(task)).flatMap((task) => task.subtasks.filter((x) => !isDone(x))).sort(byDue);
const doneCount = (task) => task.subtasks.filter(isDone).length;
const share = (task) => task.subtasks.length ? doneCount(task) / task.subtasks.length : Number(isComplete(task));
const anyLate = (task) => openSubtasks([task]).some(isLate);
function taskStatus(task) {
  const open = task.subtasks.filter((x) => !isDone(x));
  if (task.status === 'archived') return ['Archived', 'n'];
  if (isComplete(task)) return ['Completed', 'd'];
  if (open.some(isLate)) return ['Overdue', 'o'];
  if (open.length && open.every((x) => !x.assigned_to)) return ['Available', 'n'];
  return task.subtasks.some((x) => isDone(x) || isStarted(x)) ? ['In progress', 'p'] : ['Not started', 'n'];
}
const subtaskStatus = (subtask) => isDone(subtask) ? ['Completed', 'd'] : isStarted(subtask) ? ['In progress', 'p'] : ['Not started', 'n'];

/* ---- Dates, in the reader's own time zone ---- */
const midnight = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const daysAway = (iso) => Math.round((midnight(new Date(iso)) - midnight(new Date())) / 864e5);
const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'});
function day(iso) {
  const far = Math.abs(daysAway(iso)) > 300;
  return new Date(iso).toLocaleDateString('en-GB', {weekday: far ? undefined : 'short', day: 'numeric', month: 'short', year: far ? 'numeric' : undefined}).replace(',', '');
}
function dueText(subtask, withTime = false) {
  const iso = subtask?.deadline;
  if (!iso) return 'No date';
  if (isDone(subtask)) return day(iso);
  const away = daysAway(iso);
  if (isLate(subtask)) return away === 0 ? 'Late today' : away === -1 ? '1 day late' : `${-away} days late`;
  if (away === 0) return `Today ${clock(iso)}`;
  if (away === 1) return `Tomorrow ${clock(iso)}`;
  return day(iso) + (withTime ? ` ${clock(iso)}` : '');
}
const ago = (iso) => ({0: 'today', '-1': 'yesterday'})[daysAway(iso)] || `on ${day(iso)}`;

/* ---- Small pieces of screen ---- */
const PRIORITY = {high: 'High priority', medium: 'Medium priority', low: 'Low priority'};
const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((word) => [...word][0]).join('').toUpperCase();
const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;
const chip = ([label, tone]) => html`<span class="chip ${tone}">${label}</span>`;
const bar = (part) => html`<span class="bar" aria-hidden="true"><span style="width: ${part * 100}%"></span></span>`;
const picked = {};
const pills = (group, list) => list.map(([id, label, count]) => html`<button type="button" data-do="pick" data-id="${group}/${id}" aria-pressed="${String(picked[group] === id)}">${label} <span>${count}</span></button>`);
const note = (strong, text) => html`<div class="box note"><div class="strong">${strong}</div><div class="small">${text}</div></div>`;

function taskTable(tasks, base, extra = () => null) {
  return html`<table class="table tasks">
    <thead><tr><th scope="col" style="width: 36%">Task</th><th scope="col" style="width: 16%">Progress</th><th scope="col" style="width: 14%">People</th><th scope="col" style="width: 16%">Due</th><th scope="col" style="width: 18%">Status</th></tr></thead>
    <tbody>${tasks.map((task) => {
      const names = [...new Map(task.subtasks.filter((x) => x.assigned_to).map((x) => [x.assigned_to, x.assigned_to_name])).values()];
      const next = isOver(task) ? [...task.subtasks].sort(byDue).filter((x) => x.deadline).at(-1) : openSubtasks([task])[0];
      const more = names.length > 3 ? names.length - 2 : 0;
      return html`<tr data-href="#${base}/${task.id}" class="${task.id === openId ? 'on' : ''}">
        <th scope="row"><a href="#${base}/${task.id}">${task.title}</a><div class="small">${extra(task) || PRIORITY[task.priority]}</div></th>
        <td><div class="meter">${bar(share(task))}<span class="small">${doneCount(task)}/${task.subtasks.length}</span></div></td>
        <td style="padding-right: 0">${names.length ? html`<div class="faces">${names.slice(0, more ? 2 : 3).map((name) => html`<span title="${name}">${initials(name)}</span>`)}${more > 0 && html`<span title="${names.slice(2).join(', ')}">+${more}</span>`}</div>` : html`<span class="small">No one</span>`}</td>
        <td>${isOver(task) && next ? day(next.deadline) : html`<span class="${next && isLate(next) ? 'late' : ''}">${dueText(next)}</span>`}</td>
        <td>${chip(taskStatus(task))}</td>
      </tr>`;
    })}</tbody>
  </table>`;
}

/* ---- Task history ---- */
function sentence({what, subtask, from, to}, action) {
  const it = subtask === undefined ? 'this task' : `“${subtask}”`;
  switch (what) {
    case 'added': return `added ${it}`;
    case 'removed': return `removed ${it}`;
    case 'title': return `renamed ${it} to “${to}”`;
    case 'description': return `changed the details of ${it}`;
    case 'priority': return `set ${it} to ${to} priority`;
    case 'deadline': return to ? `set the due date of ${it} to ${day(to)} ${clock(to)}` : `removed the due date of ${it}`;
    case 'assigned_to': return action === 'subtask.claimed' ? `took ${it}` : to ? `gave ${it} to ${to}` : `took ${from || 'the person'} off ${it}`;
    case 'progress': return {completed: 'finished ', in_progress: from === 'completed' ? 'reopened ' : 'started ', testing: 'started testing '}[to]?.concat(it) || `set ${it} back to not started`;
    case 'status': return `${{archived: 'archived', completed: 'completed'}[to] || 'reopened'} ${it}`;
    default: return `changed ${it}`;
  }
}
const eventLines = (event) => event.changes?.map((change) => sentence(change, event.action)) || [event.action === 'task.created' ? 'created this task' : 'changed this task'];
const eventPerson = (event) => event.actor === user.id ? 'You' : event.actor_name || 'Someone';
let historyOf = '';
async function showHistory(task) {
  const key = `${task.id} ${task.updated_at}`, list = $('history-list');
  if (!$('history').open || historyOf === key) return;
  if (!historyOf.startsWith(task.id)) fill(list, html`<p class="small">Loading…</p>`);
  historyOf = key;
  try {
    const events = await call(`/tasks/${task.id}/history/`);
    if (historyOf !== key) return;
    fill(list, html`<ul>${events.map((event) => html`<li><div class="between"><span class="strong wrap">${eventPerson(event)}</span><span class="small">${day(event.created_at)} ${clock(event.created_at)}</span></div>
      ${eventLines(event).map((line) => html`<div class="wrap">${line}</div>`)}</li>`)}</ul>${events.length === 50 && html`<p class="small">Only the newest 50 changes are shown.</p>`}`);
  } catch (error) {
    if (historyOf !== key) return;
    historyOf = '';
    fill(list, html`<p class="error">${explain(error)}</p>`);
  }
}
document.addEventListener('toggle', (event) => {
  const task = event.target.id === 'history' && allTasks.find((x) => x.id === openId);
  if (task) showHistory(task);
}, true); // This event does not bubble.

/* ---- Messages and questions ---- */
let toastTimer, undoStep;
function say(text, undo) {
  $('toast-text').textContent = text;
  $('undo').hidden = !undo;
  $('toast').hidden = false;
  undoStep = undo;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 8000);
}
function hideToast() {
  const hadFocus = $('toast').contains(document.activeElement);
  $('toast').hidden = true;
  if (hadFocus) title().focus({preventScroll: true});
}
function ask(heading, text, yes) {
  const dialog = $('ask');
  $('ask-title').textContent = heading;
  $('ask-text').textContent = text;
  $('ask-yes').textContent = yes;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((answer) => dialog.addEventListener('close', () => answer(dialog.returnValue === 'yes'), {once: true}));
}
const explain = (error) => error instanceof TypeError ? 'Could not reach WizDesk. Check your connection and try again.' : error.message;

/* ---- Data ---- */
let user = null;
let allTasks = [];
let loaded = false;
let loads = 0; // The newest download or change wins; older answers are dropped.

async function call(path, method = 'GET', body) {
  const response = await fetch(`/api${path}`, {method, headers: body ? {'Content-Type': 'application/json'} : {}, body: body && JSON.stringify(body)});
  if (response.ok) return response.json();
  const problem = await response.json().catch(() => ({}));
  throw Object.assign(new Error(problem.error || 'Something went wrong. Please try again.'), {refused: response.status});
}
function keepTask(task) {
  loads++;
  allTasks = allTasks.some((x) => x.id === task.id) ? allTasks.map((x) => x.id === task.id ? task : x) : [task, ...allTasks];
  draw();
}
const findSubtask = (id) => allTasks.flatMap((task) => task.subtasks).find((x) => x.id === id);
async function setProgress(subtask, progress) {
  await call(`/tasks/subtask/${subtask.id}/progress/`, 'POST', {progress});
  keepTask(await call(`/tasks/${subtask.task_id}/`));
}

/* ---- Address: #screen, #screen/task, #screen/task/edit or #screen/new ---- */
let screen = '', openId = '', editing = false;
function route() {
  const [name, id = '', edit] = location.hash.slice(1).split('/');
  screen = Object.hasOwn(screens, name) ? name : Object.keys(screens)[0];
  openId = id;
  editing = id === 'new' || edit === 'edit';
  $('heading').textContent = screens[screen];
  document.title = `${screens[screen]} - WizDesk`;
  for (const link of document.querySelectorAll('.menu a')) {
    if (link.hash === `#${screen}`) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
  if (loaded) draw();
}
function showPanel(open) {
  $('panel').hidden = !open;
  $('desk').classList.toggle('has-panel', open);
}
window.addEventListener('hashchange', () => {
  const before = {screen, openId, panel: !$('panel').hidden};
  route();
  if (!$('panel').hidden) {
    $('panel').scrollTop = 0;
    if (matchMedia('(max-width: 1159px)').matches) scrollTo(0, 0);
    (editing ? $('form-title') : title()).focus({preventScroll: true});
  } else if (before.panel && before.screen === screen) {
    (document.querySelector(`a[href="#${screen}/${CSS.escape(before.openId)}"]`) || title()).focus();
  } else {
    scrollTo(0, 0);
    title().focus({preventScroll: true});
  }
});

/* ---- Clicks, changes and submits all arrive here, by data-do ---- */
const actions = {
  skip: () => title().focus(),
  theme() {WizDeskTheme.toggle(); nameTheme(); $('account').open = false;},
  logout: () => WizDeskAPI.logout(),
  hideToast,
  async undo() {const step = undoStep; hideToast(); await step();},
  pick(id) {const [group, value] = id.split('/'); picked[group] = value; draw();},
  redraw: () => draw(),
  retry: () => begin(),
  async switchRole() {
    WizDeskAPI.enter((await call('/auth/demo/', 'POST', {role: role === 'leader' ? 'MEMBER' : 'LEADER', team: user.team.id})).user);
  },
  async copyDemo() {
    const link = `${location.origin}/index.html#demo=${user.team.id}`;
    try {await navigator.clipboard.writeText(link); say('Link copied. Open it in a private window.');}
    catch {say(`Copying did not work. The link is ${link}`);}
  },
};
const nameTheme = () => {$('theme').textContent = WizDeskTheme.isDark() ? 'Use light mode' : 'Use dark mode';};
const busy = new Set();
async function act(event) {
  const account = $('account');
  if (event.type === 'click' && account.open && (!account.contains(event.target) || event.target.closest('a'))) account.open = false;
  const el = event.target.closest('[data-do]');
  if (!el) {
    const row = event.type === 'click' && !event.target.closest('a') && event.target.closest('tr[data-href]');
    if (row) location.hash = row.dataset.href;
    return;
  }
  const wanted = el.matches('form') ? 'submit' : el.matches('[type=search]') ? 'input' : el.matches('select, input') ? 'change' : 'click';
  if (event.type !== wanted) return;
  if (el.matches('form, a')) event.preventDefault();
  const key = nameOf(el);
  if (busy.has(key)) return;
  busy.add(key);
  try {await actions[el.dataset.do](el.dataset.id, el);}
  catch (error) {
    say(explain(error));
    drawn = new WeakMap(); // Puts a refused tick or choice back to what the server has.
    if (loaded) draw();
    if (loaded && error.refused) load().catch(() => {}); // Someone else may have changed it.
  } finally {busy.delete(key);}
}
for (const type of ['click', 'submit', 'change', 'input']) document.addEventListener(type, act);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('account').open) {$('account').open = false; $('account').querySelector('summary').focus();}
});

/* ---- Start ---- */
let role;
async function refresh() {
  const team = user?.team?.id;
  user = await WizDeskAPI.initialize(role);
  $('team-name').textContent = user.team_name;
  $('my-name').textContent = user.name;
  $('my-initials').textContent = initials(user.name);
  $('demo').hidden = !user.team.demo;
  $('switch-role').textContent = role === 'leader' ? 'See it as a member' : 'See it as the leader';
  await load();
  if (team && team !== user.team.id) say(`You are now in ${user.team_name}`);
}
async function begin() {
  fill($('state'), 'Loading…');
  try {
    await refresh();
    WizDeskAPI.poll(refresh);
  } catch (error) {
    fill($('state'), html`<p>${explain(error)}</p><button type="button" class="quiet" data-do="retry" style="margin-top: 12px">Try again</button>`);
  }
}
function boot(as) {
  role = as;
  nameTheme();
  route();
  return begin();
}
// Every draw() starts here: shows the current screen and hides the others.
function showScreen() {
  loaded = true;
  $('state').hidden = true;
  document.querySelectorAll('[data-screen]').forEach((el) => {el.hidden = el.dataset.screen !== screen;});
}
