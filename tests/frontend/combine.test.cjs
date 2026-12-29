const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const context = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, '../../frontend/js/combine.js'), 'utf8'), context);
const plain = (value) => JSON.parse(JSON.stringify(value));

const base = {title: 'Launch', description: null, priority: 'medium', subtasks: [
  {id: 'a', title: 'Copy', description: '', priority: 'low', deadline: '2030-01-09T10:00:00Z', assigned_to: null, progress: 'not_started'},
  {id: 'b', title: 'Test', description: '', priority: 'low', deadline: null, assigned_to: 'lena', progress: 'in_progress'},
]};
const copy = (change) => {const task = structuredClone(base); change(task); return task;};
const edit = (change) => plain(context.taskEdit(base, copy(change)));
// `take` lists the clashes, by position, where the other side wins.
function combine(mine, theirs, take = []) {
  const {edit: result, clashes} = context.combine(base, copy(theirs), edit(mine));
  take.map((i) => clashes[i]).forEach((clash) => clash.drop());
  return {edit: plain(result), clashes: plain(clashes).map((x) => [x.what, x.id].filter(Boolean).join(' '))};
}
const nothing = {subtasks: [], deleted_subtask_ids: []};

test('an edit holds only what was changed', () => {
  assert.deepEqual(edit(() => {}), nothing);
  // The form gives an empty text for no details, and milliseconds in dates.
  assert.deepEqual(edit((x) => {x.description = ''; x.subtasks[0].deadline = '2030-01-09T10:00:00.000Z'; delete x.subtasks[1].assigned_to;}), nothing);
  assert.deepEqual(edit((x) => {x.title = 'New'; x.subtasks[1].assigned_to = null; x.subtasks.shift(); x.subtasks.push({title: 'Party'});}),
    {title: 'New', subtasks: [{id: 'b', assigned_to: null}, {title: 'Party'}], deleted_subtask_ids: ['a']});
});

test('changes to different things are combined without a question', () => {
  const result = combine((x) => {x.title = 'New'; x.subtasks[0].title = 'Texts'; x.subtasks.push({title: 'Party'});},
    (x) => {x.priority = 'high'; x.subtasks[0].deadline = null; x.subtasks[1].progress = 'completed';});
  assert.deepEqual(result, {clashes: [], edit: {title: 'New', subtasks: [{id: 'a', title: 'Texts'}, {title: 'Party'}], deleted_subtask_ids: []}});
});

test('the same change on both sides is no clash', () => {
  const same = (x) => {x.title = 'New'; x.subtasks[0].assigned_to = 'priya'; x.subtasks.pop();};
  assert.deepEqual(combine(same, same), {clashes: [], edit: {subtasks: [{id: 'a'}], deleted_subtask_ids: []}});
});

test('a clash keeps mine unless theirs is chosen', () => {
  const mine = (x) => {x.title = 'Mine'; x.subtasks[0].assigned_to = 'lena';}, theirs = (x) => {x.title = 'Theirs'; x.subtasks[0].assigned_to = 'priya';};
  assert.deepEqual(combine(mine, theirs), {clashes: ['title', 'assigned_to a'], edit: {title: 'Mine', subtasks: [{id: 'a', assigned_to: 'lena'}], deleted_subtask_ids: []}});
  assert.deepEqual(combine(mine, theirs, [0, 1]).edit, {subtasks: [{id: 'a'}], deleted_subtask_ids: []});
});

test('taking someone off work they just finished is asked, not done silently', () => {
  assert.deepEqual(combine((x) => {x.subtasks[1].assigned_to = null;}, (x) => {x.subtasks[1].progress = 'completed';}).clashes, ['assigned_to b']);
});

test('removing a subtask that changed meanwhile is asked', () => {
  const mine = (x) => {x.subtasks = [];}, theirs = (x) => {x.subtasks[1].progress = 'completed';};
  assert.deepEqual(combine(mine, theirs), {clashes: ['removed b'], edit: {subtasks: [], deleted_subtask_ids: ['a', 'b']}});
  assert.deepEqual(combine(mine, theirs, [0]).edit.deleted_subtask_ids, ['a']);
});

test('a subtask removed while I changed it can come back with my change', () => {
  const mine = (x) => {x.subtasks[1].title = 'Test twice'; x.subtasks[0].title = 'Texts';}, theirs = (x) => {x.subtasks.pop();};
  assert.deepEqual(combine(mine, theirs), {clashes: ['gone b'], edit: {deleted_subtask_ids: [], subtasks: [
    {id: 'a', title: 'Texts'}, {title: 'Test twice', description: '', priority: 'low', deadline: null, assigned_to: 'lena'}]}});
  assert.deepEqual(combine(mine, theirs, [0]).edit.subtasks, [{id: 'a', title: 'Texts'}]);
});
