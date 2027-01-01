'use strict';

/**
 * Looking at a record must stay cheap: a library file is read once for the
 * screen, not at every press, and the checklist is only written when it differs.
 * What decides a RELEASE still reads the document itself.
 */

const placeholder = require('../onboarding-placeholder-check');
const jdb = require('../onboarding-journey-db');

const version = (body) => ({ body, file_name: null });

describe('the answer remembered for the screen', () => {
  test('a version is read once; a renamed file is looked at again', async () => {
    const load = jest.fn(async () => version('Still [TO CONFIRM the date]'));
    const first = await placeholder.rememberedVersionProblem('v-1', 'a.docx', load);
    expect(first).toMatch(/TO CONFIRM/);
    expect(await placeholder.rememberedVersionProblem('v-1', 'a.docx', load)).toBe(first);
    expect(load).toHaveBeenCalledTimes(1);
    await placeholder.rememberedVersionProblem('v-1', 'b.docx', load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  test('a file that could not be opened, or is missing, is never remembered', async () => {
    const answers = [null, { storage_key: 'k', storage_backend: 'nowhere' }, version('Ready')];
    const load = jest.fn(async () => answers.shift());
    expect(await placeholder.rememberedVersionProblem('v-2', '', load)).toBe('has no published version');
    expect(await placeholder.rememberedVersionProblem('v-2', '', load)).toBe('is an empty file');
    expect(await placeholder.rememberedVersionProblem('v-2', '', load)).toBeNull();
  });

  test('the release itself does not use it', () => {
    const src = require('fs').readFileSync(require.resolve('../onboarding-lifecycle'), 'utf8');
    expect(src).toContain('{ version, settings } = await checkReleasable(assignment);');
    expect(src).not.toMatch(/forScreen: true/);
  });
});

describe('the checklist is left alone when it already matches', () => {
  const list = [{ code: 'a', title: 'A', description: 'x', sortOrder: 1 }];
  const row = { code: 'a', title: 'A', description: 'x', sort_order: 1, status: 'pending' };
  test.each([
    ['the same', [row], true],
    ['changed wording', [{ ...row, title: 'Old' }], false],
    ['one missing', [], false],
    ['a retired task nobody started', [row, { code: 'z', status: 'pending' }], false],
    ['a retired task already done is history', [row, { code: 'z', status: 'done' }], true],
  ])('%s', (_n, have, same) => { expect(jdb.tasksInStep(have, list)).toBe(same); });
});
