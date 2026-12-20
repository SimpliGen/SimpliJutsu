import test from 'node:test';
import assert from 'node:assert/strict';
import { noticeAfterError, noticeStateAfterError, detailsOf, detailsText } from './hostErrors.mjs';
import { BG_DOWNLOAD_FAILED, BG_FAILED, DROP_UNSUPPORTED } from '../hostContract.mjs';

test('a refused drop raises no notice: the host has already said what to do', () => {
  assert.equal(DROP_UNSUPPORTED, 'drop_unsupported');
  const drop = Object.assign(new Error('dropped'), { code: DROP_UNSUPPORTED });
  assert.equal(noticeAfterError('clipRead', drop), null);
  assert.equal(noticeAfterError('picture', drop), null);
});

test('any other error raises the notice for what was being done', () => {
  assert.equal(noticeAfterError('clipRead', new Error('bad file')), 'clipRead');
  assert.equal(noticeAfterError('picture', Object.assign(new Error('x'), { code: 'internal' })), 'picture');
  assert.equal(noticeAfterError('clipRead', undefined), 'clipRead');
});

test('a run that could not cut its pictures out says so, by the host\'s code', () => {
  assert.equal(BG_FAILED, 'bg_failed');
  assert.equal(BG_DOWNLOAD_FAILED, 'bg_download_failed');
  const coded = (code) => Object.assign(new Error('x'), { code });
  assert.equal(noticeAfterError('runStart', coded(BG_FAILED)), 'removeBackgroundFailed');
  assert.equal(noticeAfterError('runStart', coded(BG_DOWNLOAD_FAILED)), 'removeBackgroundDownloadStopped');
  assert.equal(noticeAfterError('runStart', coded('internal')), 'runStart');
  assert.equal(noticeAfterError('runStart', new Error('x')), 'runStart');
});

const coded = (code, message = 'A fixed sentence.') => Object.assign(new Error(message), { code });

test('every code a person can act on has a notice of its own', () => {
  const expected = {
    busy: 'busy',
    not_installed: 'notInstalled',
    no_local_path: 'noLocalPath',
    plugin_updated: 'pluginUpdated',
    storage_full: 'storageFull',
    media_failed: 'mediaFailed',
    too_many: 'tooMany',
    needs_click: 'needsClick',
    too_large: 'tooLarge',
    host_timeout: 'hostTimeout',
  };
  for (const [code, key] of Object.entries(expected)) {
    for (const kind of ['clipRead', 'picture', 'runStart']) assert.equal(noticeAfterError(kind, coded(code)), key, `${kind} ${code}`);
  }
});

test('an unknown code, or inherited property name, keeps the sentence of its kind', () => {
  assert.equal(noticeAfterError('runStart', coded('something_new')), 'runStart');
  assert.equal(noticeAfterError('picture', coded('constructor')), 'picture');
  assert.equal(noticeAfterError('clipRead', coded('')), 'clipRead');
});

test('the notice state carries the code and message of an error with a string code', () => {
  assert.deepEqual(noticeStateAfterError('runStart', coded('busy', 'Another action is running.')), { key: 'busy', code: 'busy', message: 'Another action is running.' });
  assert.deepEqual(noticeStateAfterError('clipRead', coded('weird', 'x')), { key: 'clipRead', code: 'weird', message: 'x' });
});

test('a plain error has no details, and a refused drop no notice', () => {
  assert.deepEqual(noticeStateAfterError('clipRead', new Error('bad file')), { key: 'clipRead' });
  assert.deepEqual(noticeStateAfterError('clipRead', { code: 7 }), { key: 'clipRead' });
  assert.equal(noticeStateAfterError('picture', coded('drop_unsupported')), null);
});

test('details of a failed run: its code and message, nothing for a bare placeholder', () => {
  assert.deepEqual(detailsOf({ code: 'COMFY', message: 'node error' }), { code: 'COMFY', message: 'node error' });
  assert.deepEqual(detailsOf({ code: 'storage_full' }), { code: 'storage_full', message: '' });
  assert.equal(detailsOf({ code: 'failed', message: '' }), null);
  assert.equal(detailsOf({ code: 'FAILED' }), null);
  assert.equal(detailsOf({ message: 'x' }), null);
  assert.equal(detailsOf(null), null);
});

test('the copied text is the code and message, or the code alone', () => {
  assert.equal(detailsText({ code: 'busy', message: 'Wait.' }), 'busy: Wait.');
  assert.equal(detailsText({ code: 'busy', message: '' }), 'busy');
  assert.equal(detailsText(null), '');
});
