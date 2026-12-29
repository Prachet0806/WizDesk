/* The team member's screens: My work, Available, Team, Move to another team. Uses desk.js. */
'use strict';
const screens = {work: 'My work', available: 'Available', team: 'Team', move: 'Move to another team'};
Object.assign(picked, {work: 'todo', team: 'active'});
let transfers = [];

async function load() {
  const turn = ++loads;
  const lists = await Promise.all([call(`/tasks/team/${encodeURIComponent(user.team_code)}/`), call('/auth/transfer/pending/')]);
  if (turn !== loads) return;
  [allTasks, transfers] = lists;
  draw();
}

const isMine = (subtask) => subtask.assigned_to === user.id;
const freeSubtasks = () => openSubtasks(allTasks).filter((x) => !x.assigned_to);

function draw() {
  showScreen();
  const free = freeSubtasks().length;
  $('free-count').hidden = !free;
  fill($('free-count'), html`${free}<span class="unseen"> free to take</span>`);
  ({work: drawWork, available: drawAvailable, team: drawTeam, move: drawMove})[screen]();
  drawPanel();
}

const takeButton = (x) => html`<button type="button" class="quiet" data-do="take" data-id="${x.id}" aria-label="Take ${x.title}">Take</button>`;
const offers = (list) => html`<ul class="box list">${list.map((x) => html`<li class="offer"><div><div class="strong wrap">${x.title}</div>
  <div class="small wrap">${x.task_title}</div><div class="small">${x.deadline ? `Due ${dueText(x, true)}` : 'No date'}, ${x.priority} priority</div>
  ${x.description && html`<div class="small wrap" style="white-space: pre-line">${x.description}</div>`}</div>${takeButton(x)}</li>`)}</ul>`;

/* ---- My work ---- */
function drawWork() {
  const todo = openSubtasks(allTasks).filter(isMine), done = allTasks.flatMap((task) => task.subtasks).filter((x) => isMine(x) && isDone(x))
    .sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || ''));
  fill($('work-pills'), pills('work', [['todo', 'To do', todo.length], ['done', 'Done', done.length]]));
  const sunday = (7 - new Date().getDay()) % 7, away = (x) => x.deadline ? daysAway(x.deadline) : Infinity;
  const groups = (picked.work === 'done' ? [['Completed', done]] : [
    ['Late', todo.filter(isLate)], ['Today', todo.filter((x) => !isLate(x) && away(x) === 0)],
    ['This week', todo.filter((x) => away(x) > 0 && away(x) <= sunday)], ['Later', todo.filter((x) => away(x) > 0 && away(x) > sunday)],
  ]).filter(([, list]) => list.length);
  fill($('work-list'), groups.length ? groups.map(([name, list]) => html`<section class="stack"><h2>${name}</h2><ul class="box list">${list.map(job)}</ul></section>`)
    : picked.work === 'done' ? note('Nothing completed yet', 'Subtasks you mark done appear here.')
    : note('You are all caught up', 'Take something from Available, or wait for your team leader to assign you work.'));

  const free = freeSubtasks();
  $('free-few').hidden = !free.length;
  $('free-all').textContent = `See all ${free.length}`;
  fill($('free-few-list'), offers(free.slice(0, 3)));
}
function job(x) {
  const [does, label, look] = isDone(x) ? ['in_progress', 'Reopen', 'quiet'] : isStarted(x) ? ['completed', 'Mark done', 'go'] : ['in_progress', 'Start', 'quiet'];
  return html`<li class="job"><div><a class="strong wrap" href="#team/${x.task_id}" style="text-decoration: none">${x.title}</a><div class="small wrap">${x.task_title}</div>
    ${x.description && html`<div class="small wrap" style="white-space: pre-line">${x.description}</div>`}</div>
    <span class="when ${isLate(x) ? 'late' : ''}">${dueText(x)}</span><span class="state">${chip(subtaskStatus(x))}</span>
    <button type="button" class="${look}" data-do="${does}" data-id="${x.id}" aria-label="${label}: ${x.title}">${label}</button></li>`;
}

/* ---- Available ---- */
function drawAvailable() {
  const free = freeSubtasks();
  fill($('free-list'), free.length ? offers(free) : note('Everything has a person', 'New subtasks appear here when your team leader adds them.'));
}

/* ---- Team ---- */
function drawTeam() {
  const live = allTasks.filter((task) => !isOver(task)), over = allTasks.filter(isOver);
  fill($('team-pills'), pills('team', [['active', 'Active', live.length], ['completed', 'Completed', over.length]]));
  const shown = (picked.team === 'completed' ? over : live).sort((a, b) => byDue(openSubtasks([a])[0] || {}, openSubtasks([b])[0] || {}));
  fill($('team-list'), shown.length ? taskTable(shown, 'team') : note(picked.team === 'completed' ? 'No completed tasks yet' : 'No active tasks', 'Tasks your team leader creates appear here.'));
}
function drawPanel() {
  const task = screen === 'team' && allTasks.find((x) => x.id === openId);
  showPanel(!!task);
  if (!task) return;
  $('panel-back').href = '#team';
  fill($('task-head'), html`<h2 id="panel-title" tabindex="-1">${task.title}</h2>
    <div class="row small" style="margin-top: 8px">${chip(taskStatus(task))}<span>${PRIORITY[task.priority]}</span></div>
    ${task.description && html`<p class="wrap" style="margin-top: 14px; white-space: pre-line">${task.description}</p>`}`);
  fill($('subtasks'), task.subtasks.map((x) => html`<li class="offer"><div><div class="strong wrap">${x.title}</div>
    <div class="small wrap">${isMine(x) ? 'You' : x.assigned_to_name || 'No one yet'}, ${dueText(x, true)}</div>
    ${x.description && html`<div class="small wrap" style="white-space: pre-line">${x.description}</div>`}</div>
    ${!x.assigned_to && !isOver(task) ? takeButton(x) : chip(subtaskStatus(x))}</li>`));
  showHistory(task);
}

/* ---- Move to another team ---- */
const MOVES = {
  PENDING_CURRENT: ['Waiting', 'p', 'Your team leader decides first.'], PENDING_FUTURE: ['Waiting', 'p', 'Your leader agreed. Their leader decides next.'],
  APPROVED: ['Approved', 'd', ''], REJECTED: ['Rejected', 'n', ''],
};
function drawMove() {
  fill($('moves'), transfers.length ? html`<ul class="box list">${transfers.map((x) => html`<li class="offer"><div><div class="strong wrap">${x.future_team_name}</div>
    <div class="small">Asked ${ago(x.created_at)}. ${MOVES[x.status][2]}</div></div>${chip(MOVES[x.status])}</li>`)}</ul>` : html`<div class="box note">You have not asked to move.</div>`);
}

/* ---- What the buttons do ---- */
async function change(id, progress, text) {
  const subtask = findSubtask(id), before = subtask.progress;
  await setProgress(subtask, progress);
  say(`${subtask.title} ${text}`, () => setProgress(subtask, before));
}
Object.assign(actions, {
  in_progress: (id) => change(id, 'in_progress', isDone(findSubtask(id)) ? 'is open again' : 'started'),
  completed: (id) => change(id, 'completed', 'is done'),
  async take(id) {
    const subtask = findSubtask(id);
    await call(`/tasks/subtask/${id}/take/`, 'POST');
    keepTask(await call(`/tasks/${subtask.task_id}/`));
    say(`${subtask.title} is now yours`);
  },
  async move() {
    const input = $('move-code'), code = input.value.trim().toUpperCase();
    $('move-error').textContent = '';
    if (!code) {
      $('move-error').textContent = 'Enter the team code.';
      return input.focus();
    }
    try {
      await call('/auth/transfer/request/', 'POST', {future_team_code: code});
      input.value = '';
      say('Request sent');
      await load();
    } catch (error) {$('move-error').textContent = explain(error);}
  },
});
boot('member');
