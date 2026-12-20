import test from 'node:test';
import assert from 'node:assert/strict';
import { noticeAfterError } from './hostErrors.mjs';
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
