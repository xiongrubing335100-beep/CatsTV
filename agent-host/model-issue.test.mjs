import test from 'node:test';
import assert from 'node:assert/strict';
import { publicDurableTurn } from './durable-turn-projection.mjs';

test('history and live results expose only safe model failure details', () => {
  for (const errorReason of ['model_error', 'provider_error']) {
    const project = (error, failedModel = 'example/model-1') => publicDurableTurn({ errorReason, error, failedModel });
    const quota = project('402: {"message":"积分不足，需要0.01积分，当前只有0.00积分","type":"insufficient_quota","debug":"sk-secret"}');
    assert.deepEqual(quota.modelIssue, { kind: 'quota', model: 'example/model-1', required: '0.01', available: '0.00' });
    assert.doesNotMatch(JSON.stringify(quota), /sk-|debug|failedModel/);
    for (const [error, kind] of Object.entries({
      '429 insufficient_quota': 'quota', '429 busy': 'rate_limited', '401 unauthorized': 'auth',
      '402 payment': 'billing', '403 denied': 'permission', '404 model_not_found': 'model',
      '404 path': 'protocol', '400 unsupported tools': 'tools', 'fetch failed': 'network',
      'HTTP 504': 'timeout', '502 upstream': 'provider_unavailable',
    })) assert.deepEqual(project(error, 'https://private').modelIssue, { kind });
    assert.equal(project('failed request id 402').modelIssue, undefined);
    assert.equal(publicDurableTurn({ cancelled: true }).modelIssue, undefined);
  }
});
