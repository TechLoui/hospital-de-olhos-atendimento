import assert from 'node:assert/strict';
import test from 'node:test';
import { createFormEdits, formFingerprint, tracksEdits } from '../src/form-edits.js';

test('editing and reverting a field clears the leave guard while repeated checkbox values remain significant', () => {
  const form = { entries: [['name', 'Equipe'], ['departmentIds', 'exames'], ['departmentIds', 'recepcao']] };
  const edits = createFormEdits(value => value.entries);
  edits.watch(form);
  form.entries[0][1] = 'Outra equipe';
  assert.equal(edits.changed(form), true);
  edits.watch(form);
  assert.equal(edits.changed(form), true, 'A same-page refresh cannot overwrite the original baseline.');
  form.entries[0][1] = 'Equipe';
  assert.equal(edits.changed(form), false);
  form.entries.pop();
  assert.equal(edits.changed(form), true);
  edits.saved(form);
  assert.equal(edits.changed(form), false);
});

test('different form objects never inherit changes or credentials from an earlier session', () => {
  const edits = createFormEdits(form => form.entries);
  const first = { entries: [['initialPassword', 'only-for-test']] };
  const second = { entries: [['initialPassword', '']] };
  edits.watch(first); first.entries[0][1] = 'only-for-another-test';
  assert.equal(edits.changed(first), true);
  assert.equal(edits.changed(second), false);
  edits.watch(second);
  assert.equal(edits.changed(second), false);
  assert.equal(edits.changed(first), true);
});

test('empty file controls do not become dirty as time passes but selecting a file is a change', () => {
  const empty = lastModified => [['photo', { name: '', size: 0, type: 'application/octet-stream', lastModified }]];
  assert.equal(formFingerprint(empty(1)), formFingerprint(empty(99999)));
  assert.notEqual(formFingerprint(empty(1)), formFingerprint([['photo', { name: 'foto.png', size: 1234, type: 'image/png', lastModified: 1 }]]));
});

test('session drafts and transient tools do not trigger form discard while configuration and modal edits do', () => {
  for (const kind of ['reply', 'lead', 'login', 'testClassification', 'draftMessage']) assert.equal(tracksEdits({ dataset: { form: kind } }), false);
  for (const kind of ['flow', 'settings', 'user', 'department', 'close', 'transfer', 'saveCampaign']) assert.equal(tracksEdits({ dataset: { form: kind } }), true);
});
