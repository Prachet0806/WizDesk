/* Puts one person's edit on top of what others saved meanwhile. No page access, so it is easy to test.
   An edit holds only what the person changed, in the form the server takes:
   {title, subtasks: [{id, deadline}, {title: 'New one'}], deleted_subtask_ids: [id]}. */
'use strict';
const TASK_FIELDS = ['title', 'description', 'priority'];
const SUBTASK_FIELDS = [...TASK_FIELDS, 'deadline', 'assigned_to'];
const sameValue = (what, a, b) => what === 'deadline' ? +new Date(a || 0) === +new Date(b || 0) : (a || '') === (b || '');
const changedFields = (fields, old, typed) => Object.fromEntries(fields.filter((what) => what in typed && !sameValue(what, old[what], typed[what])).map((what) => [what, typed[what]]));
const subtaskIn = (task, id) => id && task.subtasks.find((x) => x.id === id);

function taskEdit(before, typed) {
  return {
    ...changedFields(TASK_FIELDS, before, typed),
    subtasks: typed.subtasks.flatMap((x) => {
      const old = subtaskIn(before, x.id);
      if (!old) return [x];
      const mine = changedFields(SUBTASK_FIELDS, old, x);
      return Object.keys(mine).length ? [{id: x.id, ...mine}] : [];
    }),
    deleted_subtask_ids: before.subtasks.map((x) => x.id).filter((id) => !subtaskIn(typed, id)),
  };
}

/* `before` is what the person started from, `now` what the server has. The returned edit keeps the
   person's side of every clash; calling a clash's drop() takes the other side instead. */
function combine(before, now, edit) {
  const clashes = [];
  function weigh(fields, old, current, typed, subtask) {
    const mine = changedFields(fields, current, typed); // Both chose the same: nothing left to save.
    for (const what of Object.keys(mine)) {
      // A new person restarts a subtask, so its progress counts too.
      if (sameValue(what, old[what], current[what]) && !(what === 'assigned_to' && old.progress !== current.progress)) continue;
      clashes.push({what, id: subtask?.id, subtask: subtask?.title, mine: mine[what], theirs: current[what], now: current, drop: () => delete mine[what]});
    }
    return mine;
  }
  const task = weigh(TASK_FIELDS, before, now, edit);
  const deleted = edit.deleted_subtask_ids?.filter((id) => subtaskIn(now, id)) || [];
  for (const id of deleted) {
    const old = subtaskIn(before, id), current = subtaskIn(now, id);
    if ([...SUBTASK_FIELDS, 'progress'].every((what) => sameValue(what, old[what], current[what]))) continue;
    clashes.push({what: 'removed', id, subtask: current.title, drop: () => deleted.splice(deleted.indexOf(id), 1)});
  }
  const subtasks = edit.subtasks.map((x) => {
    const old = subtaskIn(before, x.id), current = subtaskIn(now, x.id);
    if (!old) return x;
    if (current) return Object.assign(weigh(SUBTASK_FIELDS, old, current, x, current), {id: x.id});
    const again = {...Object.fromEntries(SUBTASK_FIELDS.map((what) => [what, old[what]])), ...x};
    delete again.id;
    clashes.push({what: 'gone', id: x.id, subtask: old.title, mine: again, drop: () => subtasks.splice(subtasks.indexOf(again), 1)});
    return again;
  });
  return {edit: Object.assign(task, {subtasks, deleted_subtask_ids: deleted}), clashes};
}
