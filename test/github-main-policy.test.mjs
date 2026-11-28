import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const policy = JSON.parse(readFileSync(new URL('../.github/rasterraid-main-ruleset.json', import.meta.url)));
const rules = Object.fromEntries(policy.rules.map(rule => [rule.type, rule.parameters ?? true]));
const pullRequest = rules.pull_request;
const statusChecks = rules.required_status_checks;
// These contexts and integration IDs were observed on RasterRaid pull request 50.
const checkedContribution = {
  pullRequest: true, updatedBase: true, unresolvedThreads: 0, mergeMethod: 'squash',
  results: [
    { context: 'verify (24)', integration_id: 15368, conclusion: 'success' },
    { context: 'verify (26)', integration_id: 15368, conclusion: 'success' },
    { context: 'dependency-review', integration_id: 15368, conclusion: 'success' },
    { context: 'CodeQL', integration_id: 57789, conclusion: 'success' },
  ],
};

function evaluateMainUpdate(update) {
  if (rules.deletion && update.delete) return 'branch deletion';
  if (rules.non_fast_forward && update.force) return 'force push';
  if (pullRequest && !update.pullRequest) return 'pull request required';
  if (!pullRequest.allowed_merge_methods.includes(update.mergeMethod)) return 'merge method';
  if (pullRequest.required_review_thread_resolution && update.unresolvedThreads) return 'open review threads';
  if (statusChecks.strict_required_status_checks_policy && !update.updatedBase) return 'outdated base';
  for (const required of statusChecks.required_status_checks) {
    const pass = update.results.some(result => result.context === required.context &&
      result.integration_id === required.integration_id && ['success', 'skipped', 'neutral'].includes(result.conclusion));
    if (!pass) return required.context;
  }
  return 'allowed';
}

test('prepared main rules admit a pull request with checked GitHub integrations', () => {
  assert.equal(policy.target, 'branch');
  assert.equal(policy.enforcement, 'active');
  assert.deepEqual(policy.conditions.ref_name, { include: ['refs/heads/main'], exclude: [] });
  assert.deepEqual(policy.bypass_actors, []);
  assert.equal(pullRequest.required_approving_review_count, 0);
  assert.deepEqual(statusChecks.required_status_checks, checkedContribution.results.map(
    ({ context, integration_id }) => ({ context, integration_id })));
  assert.equal(evaluateMainUpdate(checkedContribution), 'allowed');
});

test('prepared main rules reject bypass, unsafe ref changes and missing, failed or untrusted checks', () => {
  const withoutCodeQl = checkedContribution.results.filter(result => result.context !== 'CodeQL');
  const spoofed = [...withoutCodeQl, { context: 'CodeQL', integration_id: 15368, conclusion: 'success' }];
  const failed = checkedContribution.results.map(result => result.context === 'verify (26)'
    ? { ...result, conclusion: 'failure' } : result);
  for (const [change, reason] of [
    [{ pullRequest: false }, 'pull request required'],
    [{ delete: true }, 'branch deletion'],
    [{ force: true }, 'force push'],
    [{ mergeMethod: 'merge' }, 'merge method'],
    [{ updatedBase: false }, 'outdated base'],
    [{ unresolvedThreads: 1 }, 'open review threads'],
    [{ results: withoutCodeQl }, 'CodeQL'],
    [{ results: spoofed }, 'CodeQL'],
    [{ results: failed }, 'verify (26)'],
  ]) assert.equal(evaluateMainUpdate({ ...checkedContribution, ...change }), reason);
});
