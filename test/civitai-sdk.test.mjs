import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { defineBlock } from '@civitai/app-sdk/manifest';
import { initialize } from '@civitai/sdk';
import { createFakeTransport } from '@civitai/sdk/testing';
import { studySpending } from '../src/project-budget.mjs';
import { batchQuotePrices, quotePrice } from '../src/quotes.mjs';
import { createWorkflowSession, workflowRecord } from '../src/workflow-session.mjs';

const estimate = (cost, fields = {}) => ({ workflowId: 'wf_estimate', status: 'pending', cost, ...fields });

test('the current Civitai App SDK accepts the real manifest and rejects a missing version', async () => {
  const manifest = JSON.parse(await readFile(new URL('../block.manifest.json', import.meta.url)));
  assert.equal(defineBlock({ manifest }).blockId, 'rasterraid');
  const invalid = { ...manifest };
  delete invalid.version;
  assert.throws(() => defineBlock({ manifest: invalid }), { name: 'BlockManifestError' });
});

test('the current Civitai SDK delivers estimate fields for both hosts without submitting', async () => {
  const snapshot = estimate({ total: 30, quoted: 8, authorFee: 2 });
  for (const origin of ['https://civitai.com', 'https://civitai.red']) {
    const calls = [];
    const app = await initialize({
      siteUrl: origin + '/api/v1',
      transport: createFakeTransport({
        token: { raw: 'fixture-token', kind: 'block', scopes: ['ai:write:budgeted'], expiresAt: new Date(Date.now() + 60_000) },
      }),
      fetch: async (url, options) => {
        calls.push([String(url), options?.method]);
        return Response.json({ snapshot });
      },
    });
    const body = { kind: 'workflow', steps: [{ $type: 'chatCompletion', name: 'compare', input: { model: 'fixture' } }] };
    const reply = await app.workflows.estimate(body);
    assert.deepEqual(calls, [[origin + '/api/v1/blocks/workflows/estimate', 'POST']]);
    assert.deepEqual(quotePrice(reply), { total: 10, authorFee: 2, reserved: 30 });
  }
});

test('batch aggregates validate reservation amounts while each card uses its own quote', () => {
  const snapshots = [
    estimate({ total: 30, quoted: 8, authorFee: 2 }),
    estimate({ total: 12, quoted: null }),
    estimate({ total: 5, authorFee: 0 }),
    estimate({ total: 4, quoted: 2, authorFee: 2 }, { overBudget: true, budget: 3 }),
    { workflowId: 'failed', status: 'failed' },
  ];
  const aggregate = { total: 51, pricedCells: 4, cellCount: 5 };
  assert.deepEqual(batchQuotePrices({ snapshots, aggregate }, 5), [
    { total: 10, authorFee: 2, reserved: 30 }, null, { total: 5, authorFee: 0 },
    { total: 4, authorFee: 2, overBudget: true, budget: 3 }, null,
  ]);
  assert.throws(() => batchQuotePrices({ snapshots, aggregate: { ...aggregate, total: 19 } }, 5), TypeError);
  assert.equal(quotePrice(estimate({ total: 5, quoted: 5, authorFee: 2 })), null);
  assert.equal(quotePrice(estimate({ total: 5, quoted: '5' })), null);
  assert.deepEqual(quotePrice(estimate({ total: 5, quoted: 0 })), { total: 0, authorFee: null, reserved: 5 });
});

test('confirmation rechecks a changed reservation and stops at a host budget refusal', async () => {
  const origin = 'https://civitai.red';
  const plan = { id: 'sdk-quote', title: 'Current SDK quote',
    body: { tier: 'paid', steps: [{ $type: 'chatCompletion', name: 'compare', input: { model: 'fixture' } }] } };
  let snapshot = estimate({ total: 30, quoted: 8, authorFee: 2 });
  let writes = 0;
  let submits = 0;
  const session = createWorkflowSession({
    origin,
    client: {
      estimate: async () => snapshot,
      submit: async () => { submits++; return { workflowId: 'fixture-run', status: 'pending' }; },
    },
    journal: { read: async () => null, write: async () => { writes++; } },
  });
  await session.prepare(plan, []);
  snapshot = estimate({ total: 31, quoted: 8, authorFee: 2 });
  await session.confirm();
  assert.equal(session.state().quote.revised, true);
  assert.deepEqual(session.state().quote.price, { total: 10, authorFee: 2, reserved: 31 });
  snapshot = estimate(snapshot.cost, { overBudget: true, budget: 25 });
  await assert.rejects(session.confirm(), /25 Buzz/u);
  assert.equal(session.state().quote, null);
  assert.equal(submits, 0);
  assert.equal(writes, 0);
});

test('private receipts keep the approved hold until a study run has settled', () => {
  const origin = 'https://civitai.red';
  const study = { id: 'a'.repeat(32), stage: 'setup' };
  const record = { schema: 1, origin, operationId: 'fixture', bodyHash: 'b'.repeat(64), createdAt: 10,
    title: 'Prior run', status: 'processing', workflowId: 'wf_fixture', study,
    quote: { total: 10, authorFee: 2, reserved: 30 } };
  const stored = workflowRecord(record, origin);
  assert.deepEqual(stored.quote, record.quote);
  assert.equal(studySpending(study, [stored]).total, 30);
  const completed = workflowRecord({ ...record, status: 'succeeded',
    receipt: { status: 'succeeded', total: 10, authorFee: 2, observedAt: 15 } }, origin);
  assert.equal(studySpending(study, [completed]).total, 10);
});
