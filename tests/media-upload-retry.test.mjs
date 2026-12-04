import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isMediaUploadBusy, MediaUploadBusyError, retryMediaUpload,
} from '../frontend-web/src/modules/core/utils/mediaUploadRetry.ts';

test('retries pre-write busy responses at most twice and honors Retry-After', async (t) => {
  const delays = [];
  t.mock.method(globalThis, 'setTimeout', (callback, delay) => {
    delays.push(delay);
    queueMicrotask(callback);
  });
  t.mock.method(Math, 'random', () => 0.5);
  let attempts = 0;
  await assert.rejects(retryMediaUpload(async () => {
    attempts++;
    throw new MediaUploadBusyError(attempts === 1 ? '2' : null);
  }, () => true), MediaUploadBusyError);
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [2250, 4250]);
});

test('propagates permission, invalid file, edge throttling and ambiguous failures', async () => {
  for (const [status, code] of [[403, 'ACCESS_DENIED'], [400, 'INVALID_FILE'],
    [429, 'RATE_LIMIT_EXCEEDED'], [500, 'IMAGE_PROCESSING_BUSY'], [0, undefined]]) {
    assert.equal(isMediaUploadBusy(status, code), false);
  }
  assert.equal(isMediaUploadBusy(429, 'IMAGE_PROCESSING_BUSY'), true);
  let attempts = 0;
  const networkError = new Error('Network failure');
  await assert.rejects(retryMediaUpload(async () => {
    attempts++;
    throw networkError;
  }, () => true), networkError);
  assert.equal(attempts, 1);
});

test('stops for out-of-budget Retry-After and does not replay across sessions', async (t) => {
  let attempts = 0;
  await assert.rejects(retryMediaUpload(async () => {
    attempts++;
    throw new MediaUploadBusyError('30');
  }, () => true), MediaUploadBusyError);
  assert.equal(attempts, 1);

  let current = true;
  t.mock.method(globalThis, 'setTimeout', (callback) => {
    current = false;
    queueMicrotask(callback);
  });
  await assert.rejects(retryMediaUpload(async () => {
    attempts++;
    throw new MediaUploadBusyError('2');
  }, () => current), /Phiên đăng nhập/);
  assert.equal(attempts, 2);
});
