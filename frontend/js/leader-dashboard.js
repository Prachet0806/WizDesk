/* The team leader's screens: Overview, Tasks, People, Performance. Uses desk.js. */
'use strict';
const screens = {overview: 'Overview', tasks: 'Tasks', people: 'People', performance: 'Performance'};
Object.assign(picked, {tasks: 'active', people: 'team'});
let members = [], pending = [], rejected = [], transfers = [];

async function load() {
  const turn = ++loads, code = encodeURIComponent(user.team_code);
  const lists = await Promise.all([
    call(`/tasks/team/${code}/`), call(`/auth/team/${code}/all-members/`), call(`/auth/team/${code}/pending-requests/`),
    call(`/auth/team/${code}/rejected-members/`), call('/auth/transfer/pending/'),
  ]);
  if (turn !== loads) return;
  [allTasks, members, pending, rejected, transfers] = lists;
  members = members.filter((person) => person.role === 'MEMBER');
  draw();
}

function draw() {
  showScreen();
  const waiting = pending.length + transfers.length;
  $('waiting-count').hidden = !waiting;
  fill($('waiting-count'), html`${waiting}<span class="unseen"> waiting for approval</span>`);
  $('new-task').hidden = !['overview', 'tasks'].includes(screen);
  ({overview: drawOverview, tasks: drawTasks, people: drawPeople, performance: drawPerformance})[screen]();
  drawPanel();
}

/* Open and finished subtasks per member, from the tasks themselves. */
function memberStats() {
  const counts = new Map(members.map((person) => [person.id, {open: 0, done: 0}]));
  for (const task of allTasks) for (const subtask of task.subtasks) {
    const count = counts.get(subtask.assigned_to);
    if (!count) continue;
    if (isDone(subtask)) count.done++; else if (!isOver(task)) count.open++;
  }
  return members.map((person) => {
    const {open, done} = counts.get(person.id);
    return {...person, open, done, all: open + done, rate: rate(done, open + done)};
  });
}
// 199 of 200 is 99%, not 100%.
const rate = (done, all) => all ? Math.min(done < all ? 99 : 100, Math.round(done / all * 100)) : 0;

/* ---- Overview ---- */
function drawOverview() {
  const live = allTasks.filter((task) => !isOver(task)), open = openSubtasks(allTasks), late = live.filter(anyLate).length;
  fill($('figures'), [
    [live.length, 'Active tasks'], [late, 'Overdue', late && 'late'], [open.filter((x) => !x.assigned_to).length, 'Subtasks without a person'],
    [allTasks.filter(isComplete).length, 'Completed tasks'],
  ].map(([count, label, tone]) => html`<li><strong class="${tone || ''}">${count}</strong><span class="small">${label}</span></li>`));

  fill($('due-next'), open.length ? html`<table class="table">
    <thead><tr><th scope="col" style="width: 52%">Subtask</th><th scope="col" style="width: 26%">Person</th><th scope="col" style="width: 22%">Due</th></tr></thead>
    <tbody>${open.slice(0, 7).map((x) => html`<tr data-href="#tasks/${x.task_id}">
      <th scope="row"><a href="#tasks/${x.task_id}">${x.title}</a><div class="small">${x.task_title}</div></th>
      <td>${x.assigned_to_name || html`<span class="small">No one yet</span>`}</td>
      <td class="end"><span class="${isLate(x) ? 'late' : ''}">${dueText(x)}</span></td></tr>`)}</tbody>
  </table>` : note('Nothing left to do', 'New subtasks appear here, the most urgent first.'));

  fill($('waiting'), pending.length + transfers.length ? requests() : html`<div class="box note">No one is waiting for approval.</div>`);
  const stats = memberStats().sort((a, b) => b.open - a.open), most = Math.max(1, ...stats.map((x) => x.open));
  fill($('open-work'), stats.length ? html`<ul class="box list">${stats.map((x) => html`<li class="meter"><span class="wrap" style="flex: 0 0 112px">${x.name}</span>${bar(x.open / most)}<span class="small" style="flex: 0 0 60px; text-align: right">${x.open} open</span></li>`)}</ul>`
    : html`<div class="box note">No one is in the team yet. Share the join code <strong>${user.team_code}</strong> to get started.</div>`);
}

const requests = () => html`<ul class="box list medium">${[
  ...pending.map((x) => ({kind: 'join', id: x.id, name: x.name, text: `${x.email}, asked to join ${ago(x.date_joined)}`})),
  ...transfers.map((x) => ({kind: 'move', id: x.id, name: x.member_name, text: x.status === 'PENDING_CURRENT'
    ? `Wants to leave for ${x.future_team_name}. Their leader decides after you.` : `Wants to move here from ${x.current_team_name}. Their leader has agreed.`})),
].map((x) => html`<li><div class="strong wrap">${x.name}</div><div class="small wrap">${x.text}</div>
  <div class="row" style="margin-top: 10px"><button type="button" class="go" data-do="approve" data-id="${x.kind}/${x.id}" aria-label="Approve ${x.name}">Approve</button>
  <button type="button" class="quiet" data-do="reject" data-id="${x.kind}/${x.id}" aria-label="Reject ${x.name}">Reject</button></div></li>`)}</ul>`;

/* ---- Tasks ---- */
const FILTERS = [
  ['active', 'Active', (task) => !isOver(task)], ['overdue', 'Overdue', anyLate],
  ['people', 'Needs people', (task) => openSubtasks([task]).some((x) => !x.assigned_to)], ['completed', 'Completed', isOver],
];
const nextDue = (task) => openSubtasks([task])[0] || {};
const ORDERS = {due: (a, b) => byDue(nextDue(a), nextDue(b)), progress: (a, b) => share(b) - share(a), title: (a, b) => a.title.localeCompare(b.title)};

function drawTasks() {
  fill($('task-pills'), pills('tasks', FILTERS.map(([id, label, test]) => [id, label, allTasks.filter(test).length])));
  const words = $('task-search').value.trim().toLowerCase(), test = FILTERS.find(([id]) => id === picked.tasks)[2];
  const shown = allTasks.filter((task) => test(task) && [task.title, task.description, ...task.subtasks.map((x) => x.assigned_to_name)].join(' ').toLowerCase().includes(words))
    .sort(ORDERS[$('task-sort').value]);
  fill($('task-list'), shown.length ? taskTable(shown, 'tasks', (task) => {
    const free = openSubtasks([task]).filter((x) => !x.assigned_to).length;
    return free > 0 && `${plural(free, 'subtask needs', 'subtasks need')} a person`;
  }) : allTasks.length ? html`<div class="box note"><div class="strong">No tasks match</div><button type="button" class="quiet" data-do="resetTasks" style="margin-top: 12px">Show active tasks</button></div>`
    : note('No tasks yet', 'Create the first one with New task.'));
}

function drawPanel() {
  const task = screen === 'tasks' && allTasks.find((x) => x.id === openId);
  const form = screen === 'tasks' && editing && (openId === 'new' || !!task), view = !!task && !form;
  showPanel(form || view);
  $('task-form').hidden = !form;
  $('task-view').hidden = !view;
  $('panel').setAttribute('aria-labelledby', form ? 'form-heading' : 'panel-title');
  if (form) return openForm(task);
  if (!view) return;
  $('edit-link').href = `#tasks/${task.id}/edit`;
  if (quickFor !== task.id) $('quick-title').value = '';
  quickFor = task.id;
  $('quick-add').hidden = task.status === 'archived';
  fill($('task-head'), html`<h2 id="panel-title" tabindex="-1">${task.title}</h2>
    <div class="row small" style="margin-top: 8px">${chip(taskStatus(task))}<span>${PRIORITY[task.priority]}</span></div>
    ${task.description && html`<p class="wrap" style="margin-top: 14px; white-space: pre-line">${task.description}</p>`}
    <p class="small" style="margin-top: 14px">Created ${ago(task.created_at)}${task.created_by_name && ` by ${task.created_by_name}`}</p>`);
  fill($('task-progress'), html`<div class="between" style="margin-bottom: 8px"><h3>Subtasks</h3><span class="small">${doneCount(task)} of ${task.subtasks.length} done</span></div>${bar(share(task))}`);
  const locked = task.status === 'archived' && html`disabled`;
  fill($('subtasks'), task.subtasks.map((x) => html`<li>
    <label class="${isDone(x) ? 'is-done' : ''}"><input type="checkbox" data-do="tick" data-id="${x.id}" ${isDone(x) && html`checked`} ${locked}><span>${x.title}</span>${isStarted(x) && chip(subtaskStatus(x))}</label>
    ${x.description && html`<div class="under small wrap" style="white-space: pre-line">${x.description}</div>`}
    <div class="under meter"><select class="field" data-do="assign" data-id="${x.id}" aria-label="Person for ${x.title}" ${isDone(x) ? html`disabled` : locked}>${personOptions(x)}</select>
    <span class="small when ${isLate(x) ? 'late' : ''}">${isDone(x) ? 'Done' : dueText(x, true)}</span></div></li>`));
  showHistory(task);
}

// Finished work keeps the name of people who have left the team.
const personOptions = (x) => html`<option value="">No one yet</option>
  ${x.assigned_to && !members.some((person) => person.id === x.assigned_to) && html`<option value="${x.assigned_to}" selected>${x.assigned_to_name || 'Former member'} (left the team)</option>`}
  ${members.map((person) => html`<option value="${person.id}" ${person.id === x.assigned_to && html`selected`}>${person.name}</option>`)}`;

/* ---- New and edit form. Once something is typed, refreshes leave it alone. ---- */
let formFor = null, formTask = null, formTouched = false, quickFor = '';
$('task-form').addEventListener('input', () => {formTouched = true;});
const option = (value, label, current) => html`<option value="${value}" ${value === current && html`selected`}>${label}</option>`;
const formRow = (x) => html`<div class="fields" role="group" aria-label="Subtask" data-id="${x.id || ''}">
  <input class="field" name="title" aria-label="Subtask name" placeholder="What needs doing?" maxlength="255" autocomplete="off" value="${x.title}">
  <div class="pair"><select class="field" name="person" aria-label="Person">${personOptions(x)}</select>
  <select class="field" name="priority" aria-label="Subtask priority">${Object.entries(PRIORITY).reverse().map(([value, label]) => option(value, label, x.priority || 'medium'))}</select></div>
  <label class="meter"><span class="small">Due</span><input class="field" name="deadline" type="datetime-local" value="${WizDeskAPI.toLocalInput(x.deadline)}"></label>
  <div class="between"><details style="flex: 1" ${x.description && html`open`}><summary>Details</summary><textarea class="field" name="description" aria-label="Subtask details" rows="2" maxlength="10000">${x.description}</textarea></details>
  <button type="button" class="link small" data-do="dropRow">Remove subtask</button></div></div>`;
const addRow = (x) => $('form-subtasks').insertAdjacentHTML('beforeend', piece(formRow(x)));

function openForm(task) {
  const key = task ? task.id : 'new';
  if (formFor === key && (formTouched || formTask?.updated_at === task?.updated_at)) return;
  if (formFor && formFor !== key && formTouched) return replaceForm();
  formFor = key;
  formTouched = false;
  formTask = task || null;
  $('form-heading').textContent = task ? 'Edit task' : 'New task';
  $('form-save').textContent = task ? 'Save changes' : 'Create task';
  $('form-delete').hidden = !task;
  $('form-title').value = task?.title || '';
  $('form-description').value = task?.description || '';
  $('form-priority').value = task?.priority || 'medium';
  $('form-error').textContent = '';
  $('form-subtasks').replaceChildren();
  (task ? task.subtasks : [{title: ''}]).forEach(addRow);
}
// Another form was opened while this one still holds unsaved text.
async function replaceForm() {
  if ($('ask').open) return;
  const back = formTask ? `#tasks/${formTask.id}/edit` : '#tasks/new';
  if (!await ask('Discard what you typed?', `${formTask ? `Your changes to “${formTask.title}” are` : 'Your new task is'} not saved yet.`, 'Discard')) {
    location.hash = back;
    return;
  }
  formTouched = false;
  draw();
  $('form-title').focus();
}
function closeForm(goTo) {
  formFor = null;
  location.hash = goTo;
}

function readForm() {
  const title = $('form-title').value.trim(), subtasks = [];
  if (!title) throw new Error('Add a task name.');
  for (const row of $('form-subtasks').children) {
    const field = (name) => row.querySelector(`[name=${name}]`);
    const before = formTask?.subtasks.find((x) => x.id === row.dataset.id);
    const name = field('title').value.trim(), person = field('person').value || null, details = field('description').value;
    if (field('deadline').validity.badInput) throw new Error('Finish the due date, or clear it.');
    if (!name && !before && !person && !details && !field('deadline').value) continue;
    if (!name) throw new Error('Every subtask needs a name.');
    subtasks.push({
      ...(before && {id: before.id}), title: name, description: details, priority: field('priority').value,
      deadline: WizDeskAPI.toUTC(field('deadline').value, before?.deadline),
      ...(person !== (before?.assigned_to || null) && {assigned_to: person}),
    });
  }
  // Tasks that never had subtasks can still be edited.
  if (!subtasks.length && formTask?.subtasks.length !== 0) throw new Error('Add at least one subtask.');
  return {title, description: $('form-description').value, priority: $('form-priority').value, subtasks};
}

/* ---- Two people edited the same task: combine.js finds the clashes, this asks about them. ---- */
const personName = (id) => members.find((x) => x.id === id)?.name;
const choiceText = {
  title: (value) => value, description: (value) => value || 'No details', priority: (value) => PRIORITY[value],
  deadline: (value) => value ? `${day(value)} ${clock(value)}` : 'No date',
  assigned_to: (value, x) => (value ? personName(value) || x?.assigned_to_name || 'Former member' : 'No one yet') + (x && isDone(x) ? ', already done' : ''),
};
function question({what, subtask}) {
  const it = subtask === undefined ? 'this task' : `“${subtask}”`;
  return {
    removed: `You removed ${it}, but it was changed meanwhile.`, gone: `${it} was removed while you changed it.`,
    title: `You both renamed ${it}. Which name stays?`, assigned_to: `Who does ${it}?`,
  }[what] || `You both changed the ${{description: 'details', priority: 'priority', deadline: 'due date'}[what]} of ${it}. Which one stays?`;
}
function choices(clash, events) {
  if (clash.what === 'removed') return ['Remove it', 'Keep it'];
  if (clash.what === 'gone') return ['Bring it back with your changes', 'Leave it removed'];
  const theirs = events.find((event) => event.changes?.some((x) => x.what === clash.what && x.id === clash.id));
  const text = choiceText[clash.what];
  return [html`${text(clash.mine)}<span class="small">Chosen by you</span>`, html`${text(clash.theirs, clash.now)}<span class="small">${theirs ? `Chosen by ${eventPerson(theirs).replace('You', 'you in another window')}` : 'Saved now'}</span>`];
}
// The person's own edit, in the same words as the history.
const myLines = (before, edit) => [
  ...TASK_FIELDS.filter((what) => what in edit).map((what) => ({what, to: edit[what]})),
  ...edit.deleted_subtask_ids.map((id) => ({what: 'removed', id, subtask: subtaskIn(before, id).title})),
  ...edit.subtasks.flatMap((x) => x.id ? Object.keys(x).filter((what) => what !== 'id').map((what) => {
    const old = subtaskIn(before, x.id);
    return {what, id: x.id, subtask: old.title, from: old.assigned_to_name, to: what === 'assigned_to' ? personName(x[what]) : x[what]};
  }) : [{what: 'added', subtask: x.title}]),
];
async function settle(before, edit, clashes, events) {
  const clashing = (x) => clashes.some((clash) => clash.id === x.id && (clash.what === x.what || clash.what === 'gone'));
  const combined = (name, changes, action) => changes.filter((x) => !clashing(x)).map((x) => html`<li>${chip(['Combined', 'd'])}<span class="wrap"><strong>${name}</strong> ${sentence(x, action)}</span></li>`);
  const who = [...new Set(events.map(eventPerson))];
  const asked = new Set(clashes.map((x) => x.mine)); // Subtasks to bring back are a question, not a line.
  $('combine-title').textContent = `${who.length ? new Intl.ListFormat('en').format(who) : 'Someone'} changed this task while you were editing`;
  drawn.delete($('combine-list')); // Always start from the suggested answers.
  fill($('combine-list'), html`<ul>${events.map((event) => combined(eventPerson(event), event.changes || [], event.action))}${combined('You', myLines(before, {...edit, subtasks: edit.subtasks.filter((x) => !asked.has(x))}))}</ul>
    ${clashes.map((clash, i) => html`<fieldset><legend>${question(clash)}</legend><div class="picks">${choices(clash, events).map((label, side) => html`<label>
      <input type="radio" name="clash-${i}" value="${side ? 'theirs' : 'mine'}" ${side === Number(clash.what === 'removed') && html`checked`}><span class="wrap">${label}</span></label>`)}</div></fieldset>`)}`);
  const dialog = $('combine');
  dialog.returnValue = '';
  dialog.showModal();
  await new Promise((closed) => dialog.addEventListener('close', closed, {once: true}));
  if (dialog.returnValue !== 'yes') return false;
  clashes.forEach((clash, i) => {if (dialog.querySelector(`[name=clash-${i}]:checked`).value === 'theirs') clash.drop();});
  return true;
}
// Saves an edit on top of whatever others saved since `before`. Gives null if the person goes back.
async function saveEdit(before, edit) {
  const others = new Set();
  for (;;) {
    try {
      const {task} = await call(`/tasks/${before.id}/`, 'PUT', {...edit, expected_updated_at: before.updated_at});
      return {task, others: [...others]};
    } catch (error) {
      if (error.refused === 404) throw new Error('This task was deleted while you were editing. Copy what you need, then press Cancel.');
      if (error.refused !== 409) throw error;
    }
    const [now, history] = await Promise.all([call(`/tasks/${before.id}/`), call(`/tasks/${before.id}/history/`)]);
    const events = history.filter((event) => event.created_at > before.updated_at);
    const result = combine(before, now, edit);
    if (result.clashes.length && !await settle(before, result.edit, result.clashes, events)) return null;
    if (before.subtasks.length && !result.edit.subtasks.some((x) => !x.id) && now.subtasks.length === result.edit.deleted_subtask_ids.length) throw new Error('Someone removed the other subtasks. Add at least one subtask.');
    events.forEach((event) => others.add(event.actor === user.id ? 'you in another window' : eventPerson(event)));
    before = now;
    edit = result.edit;
  }
}

/* ---- People ---- */
function drawPeople() {
  fill($('join-code'), user.team_code);
  const waiting = pending.length + transfers.length;
  fill($('people-pills'), pills('people', [['team', 'Team', members.length], ['waiting', 'Waiting', waiting], ['rejected', 'Rejected', rejected.length]]));
  const views = {
    team: () => members.length ? html`<table class="table people">
      <thead><tr><th scope="col" style="width: 34%">Person</th><th scope="col">Open subtasks</th><th scope="col">Completed</th><th scope="col">Joined</th><th scope="col" style="width: 118px"><span class="unseen">Actions</span></th></tr></thead>
      <tbody>${memberStats().map((x) => html`<tr><th scope="row"><div class="strong">${x.name}</div><div class="small">${x.email}</div></th>
        <td data-label="Open">${x.open}</td><td data-label="Completed">${x.done}</td><td data-label="Joined">${day(x.approved_at || x.date_joined)}</td>
        <td class="end"><button type="button" class="quiet" data-do="removeMember" data-id="${x.id}" aria-label="Remove ${x.name}">Remove</button></td></tr>`)}</tbody>
    </table>` : html`<div class="box note medium">No one is in the team yet. Share the join code to get started.</div>`,
    waiting: () => waiting ? requests() : html`<div class="box note medium">No one is waiting for approval.</div>`,
    rejected: () => rejected.length ? html`<ul class="box list medium">${rejected.map((x) => html`<li><div class="strong wrap">${x.name}</div><div class="small wrap">${x.email}${x.rejected_at && `, rejected ${ago(x.rejected_at)}`}</div>
      <div class="row" style="margin-top: 10px"><button type="button" class="quiet" data-do="approve" data-id="join/${x.id}" aria-label="Approve ${x.name} after all">Approve after all</button>
      <button type="button" class="quiet danger" data-do="deleteRequest" data-id="${x.id}" aria-label="Delete the request from ${x.name}">Delete request</button></div></li>`)}</ul>`
      : html`<div class="box note medium">No rejected requests.</div>`,
  };
  fill($('people-list'), views[picked.people]());
}

/* ---- Performance ---- */
const RANKS = {high: (a, b) => b.rate - a.rate, low: (a, b) => a.rate - b.rate, open: (a, b) => b.open - a.open, name: (a, b) => a.name.localeCompare(b.name)};
function drawPerformance() {
  const stats = memberStats().sort(RANKS[$('people-sort').value]), sum = (key) => stats.reduce((total, x) => total + x[key], 0);
  const team = {all: sum('all'), open: sum('open'), done: sum('done')}, all = rate(team.done, team.all);
  fill($('team-rate'), html`<div class="between" style="justify-content: flex-start"><strong style="font-size: 26px">${all}%</strong><span>of assigned subtasks are completed</span></div>${bar(all / 100)}
    <div class="small">${team.done} of ${plural(team.all, 'subtask', 'subtasks')}. ${allTasks.filter(isComplete).length} of ${plural(allTasks.length, 'task is', 'tasks are')} fully completed.</div>`);
  fill($('performance-list'), stats.length ? html`<table class="table">
    <thead><tr><th scope="col" style="width: 32%">Person</th><th scope="col" style="width: 13%">Assigned</th><th scope="col" style="width: 13%">Open</th><th scope="col" style="width: 13%">Completed</th><th scope="col">Completion rate</th></tr></thead>
    <tbody>${stats.map((x) => html`<tr><th scope="row"><span class="strong">${x.name}</span></th><td data-label="Assigned">${x.all}</td><td data-label="Open">${x.open}</td><td data-label="Completed">${x.done}</td>
      <td class="fill"><div class="meter">${bar(x.rate / 100)}<span style="flex: 0 0 42px; text-align: right">${x.rate}%</span></div></td></tr>`)}</tbody>
    <tfoot><tr><th scope="row">Whole team</th><td data-label="Assigned">${team.all}</td><td data-label="Open">${team.open}</td><td data-label="Completed">${team.done}</td><td class="end" style="text-align: right">${all}%</td></tr></tfoot>
  </table>` : note('No one is in the team yet', 'Share the join code on the People screen to get started.'));
}

/* ---- What the buttons do ---- */
Object.assign(actions, {
  resetTasks() {$('task-search').value = ''; picked.tasks = 'active'; draw();},
  async tick(id, box) {
    const subtask = findSubtask(id);
    if (box.checked && !subtask.assigned_to) throw new Error('Choose a person before marking this done.');
    await setProgress(subtask, box.checked ? 'completed' : subtask.assigned_to ? 'in_progress' : 'not_started');
  },
  async assign(id, select) {
    await call(`/tasks/subtask/${id}/`, 'PUT', {assigned_to: select.value || null});
    keepTask(await call(`/tasks/${findSubtask(id).task_id}/`));
  },
  async addSubtask() {
    const input = $('quick-title'), title = input.value.trim(), task = allTasks.find((x) => x.id === openId);
    if (!title) return;
    keepTask((await saveEdit(task, {subtasks: [{title}], deleted_subtask_ids: []})).task);
    input.value = '';
  },
  addRow() {formTouched = true; addRow({title: ''}); $('form-subtasks').lastElementChild.querySelector('input').focus();},
  dropRow(id, button) {formTouched = true; button.closest('.fields').remove(); $('form-title').focus({preventScroll: true});},
  cancelForm: () => closeForm(formTask ? `#tasks/${formTask.id}` : '#tasks'),
  async saveTask() {
    $('form-error').textContent = '';
    try {
      const values = readForm(), before = formTask;
      const saved = before ? await saveEdit(before, taskEdit(before, values)) : {task: await call('/tasks/', 'POST', values), others: []};
      if (!saved) {
        $('form-error').textContent = 'Not saved yet. What you typed is still here.';
        return;
      }
      const {task, others} = saved;
      $('task-search').value = '';
      picked.tasks = isOver(task) ? 'completed' : 'active';
      closeForm(`#tasks/${task.id}`);
      keepTask(task);
      say(others.length ? `Saved, combined with changes by ${new Intl.ListFormat('en').format(others)}` : before ? 'Changes saved' : 'Task created');
    } catch (error) {$('form-error').textContent = explain(error);}
  },
  async deleteTask() {
    const task = formTask;
    if (!await ask('Delete this task?', `“${task.title}” and its ${plural(task.subtasks.length, 'subtask', 'subtasks')} are deleted for everyone. This cannot be undone.`, 'Delete task')) return;
    await call(`/tasks/${task.id}/`, 'DELETE');
    loads++;
    allTasks = allTasks.filter((x) => x.id !== task.id);
    closeForm('#tasks');
    say('Task deleted');
  },
  async approve(key) {
    const [kind, id] = key.split('/'), leaving = transfers.find((x) => x.id === id)?.status === 'PENDING_CURRENT';
    const name = [...pending, ...rejected].find((x) => x.id === id)?.name || transfers.find((x) => x.id === id)?.member_name;
    if (kind === 'join') await call('/auth/approve-member/', 'POST', {userId: id});
    else await call(`/auth/transfer/${id}/process/`, 'POST', {action: 'approve'});
    say(leaving ? `Approved. The other leader decides next about ${name}.` : `${name} is now in the team`);
    await load();
  },
  async reject(key) {
    const [kind, id] = key.split('/');
    if (kind === 'join') await call('/auth/reject-member/', 'POST', {userId: id});
    else await call(`/auth/transfer/${id}/process/`, 'POST', {action: 'reject'});
    say(kind === 'join' ? 'Request rejected' : 'Move rejected. They stay in their current team.');
    await load();
  },
  async deleteRequest(id) {
    if (!await ask('Delete this request?', `${rejected.find((x) => x.id === id).name} disappears from this list. This cannot be undone.`, 'Delete')) return;
    await call(`/auth/delete-rejected-member/${id}/`, 'DELETE');
    say('Request deleted');
    await load();
  },
  async removeMember(id) {
    const {name, open} = memberStats().find((x) => x.id === id);
    const work = open ? ` Their ${plural(open, 'open subtask becomes', 'open subtasks become')} available for others.` : '';
    if (!await ask(`Remove ${name}?`, `They lose access to the team.${work}`, 'Remove')) return;
    await call(`/auth/team/${encodeURIComponent(user.team_code)}/member/${id}/`, 'DELETE');
    say(`${name} was removed`);
    await load();
  },
  async copyCode() {
    try {await navigator.clipboard.writeText(user.team_code); say('Join code copied');}
    catch {say(`Copying did not work. The code is ${user.team_code}`);}
  },
  async changeCode() {
    if (!await ask('Change the join code?', 'The old code stops working at once. People already in the team are not affected.', 'Change code')) return;
    user.team_code = (await call(`/auth/team/${encodeURIComponent(user.team_code)}/rotate-code/`, 'POST')).team_code;
    localStorage.setItem('user', JSON.stringify(user));
    draw();
    say('Join code changed');
  },
});
boot('leader');
