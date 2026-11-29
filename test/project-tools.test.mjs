import assert from 'node:assert/strict';
import test from 'node:test';
import { matchedStillPlans, readProjectSetup, representativeExamples, setupAnalysisPlans, setupChecklistMarkdown } from '../src/setup-study.mjs';
import { normalizeShot, shotAnalysisPlans, shotListMarkdown, shotSources } from '../src/shot-list.mjs';
import { createWorkflowSession, researchOutput, workflowDelivery, workflowRecord } from '../src/workflow-session.mjs';
import { studySpending } from '../src/project-budget.mjs';
import { workflowReportMarkdown } from '../src/workflow-results-view.js';
import { discover } from '../src/search.mjs';

const origin = 'https://civitai.red';
const context = { origin, browsingLevel: 3 };
const studyId = '12'.repeat(16);
const baseModel = 'SDXL 1.0';
const checksum = '9a'.repeat(32);
function candidate(id, type, base = baseModel) {
  const modelId = id + 400;
  return { id, modelId, type, base, model: 'Model ' + id, version: '1.0', publiclyListed: true, downloadAccess: 'free',
    link: origin + '/models/' + modelId + '?modelVersionId=' + id,
    files: [{ id: id + 8000, name: id + '.safetensors', format: 'SafeTensor', fileType: 'Model', sha256: checksum }] };
}
const checkpoint = candidate(1, 'Checkpoint');
const first = candidate(2, 'LoRA');
const second = candidate(3, 'LoRA');
const wrongFamily = candidate(4, 'LoRA', 'Flux.1 D');
const samples = model => Array.from({ length: 4 }, (_, index) => ({
  id: model.versionId * 10 + index,
  link: origin + '/images/' + (model.versionId * 10 + index),
  preview: 'https://image.civitai.com/test/' + model.versionId + '-' + index + '.jpeg',
  recorded: true, settings: ['Steps 25'], creator: 'Artist ' + index, postId: index + 1,
}));
const setupOptions = {
  discoverSource: async (_, filters) => {
    assert.equal(filters.baseModel, baseModel);
    return { candidates: [checkpoint], flows: [{ status: 200 }] };
  },
  inspectExamples: async (_, model) => representativeExamples(samples(model)),
  catalogSource: async (_, __, args) => ({ data: Object.fromEntries(args.entityIds.split(',').map(id => [id, true])) }),
};
const linkedSetup = () => readProjectSetup(context, { profile: { baseModel }, candidates: [first, second, wrongFamily] }, setupOptions);

test('workspace checklist separates exact file identity, name leads, wrong family and render permissions', async () => {
  const need = { kind: 'LoRA', file: '2.safetensors' };
  const named = { kind: 'LoRA', file: '3.safetensors' };
  const profile = { runtime: 'comfyui', baseModel, assets: [need, named] };
  const audit = [
    { asset: need, check: { identity: 'hash', matching: [{ model: first, file: first.files[0] }] } },
    { asset: named, check: { identity: 'file', matching: [{ model: second, file: second.files[0] }] } },
  ];
  const free = await readProjectSetup(context, { profile, audit, candidates: [wrongFamily], trace: { unavailable: 1 } }, setupOptions);
  assert.equal(free.inputs[0].resolved.file.sha256, checksum);
  assert.equal(free.inputs[1].resolved, null);
  assert.equal(free.inputs[1].leads[0].versionId, 3);
  assert.deepEqual(free.loras.map(model => model.versionId), [2]);
  assert.equal(free.renderable, false);
  assert.equal(free.unverified, 1);
  assert.match(setupChecklistMarkdown(free), new RegExp(checksum, 'u'));
  assert.match(setupChecklistMarkdown(free), /Filename lead/u);

  const supported = await linkedSetup();
  assert.equal(supported.renderable, true);
  assert.equal(supported.parts.find(part => part.versionId === 4).family, 'Flux.1 D');
  assert.deepEqual(setupAnalysisPlans(supported).map(plan => plan.body.steps.map(step => step.$type)), [
    ['chatCompletion'],
    ['multimodalEmbedding', 'multimodalEmbedding', 'multimodalEmbedding', 'mediaCaptioning', 'mediaCaptioning', 'chatCompletion'],
  ]);
  const blocked = await readProjectSetup(context, { profile, candidates: [first, second] },
    { ...setupOptions, catalogSource: async () => ({ data: { 1: true, 2: true, 3: false } }) });
  assert.equal(blocked.renderable, false);
});

test('representative examples vary artists while retaining exact use and settings', () => {
  const input = [
    { id: 1, recorded: true, settings: ['seed'], creator: 'One', postId: 1 },
    { id: 2, recorded: true, settings: ['seed'], creator: 'One', postId: 1 },
    { id: 3, recorded: true, settings: ['seed'], creator: 'One', postId: 1 },
    { id: 4, recorded: true, settings: ['seed'], creator: 'One', postId: 1 },
    { id: 5, recorded: false, settings: ['seed'], creator: 'Two', postId: 2 },
    { id: 6, recorded: true, settings: ['seed'], creator: 'Three', postId: 3 },
    { id: 7, recorded: true, settings: [], creator: 'Four', postId: 4 },
  ];
  const { selected, sampled } = representativeExamples(input);
  assert.equal(selected.length, 4);
  assert.equal(sampled.accounts, 4);
  assert.equal(new Set(selected.map(example => example.creator)).size, 2);
  assert.ok(selected.every(example => example.recorded && example.settings.length));
});

test('all 18 paid stills hold the seeds and render settings fixed for each treatment', async () => {
  const plans = matchedStillPlans(await linkedSetup(), studyId, { prompts: ['Scene', 'Portrait', 'Still life'], style: 'linocut' });
  assert.deepEqual(plans.map(plan => plan.study.stage), ['scene', 'portrait', 'still-life']);
  assert.equal(new Set(plans.map(plan => plan.body.steps[0].input.prompt)).size, 3);
  for (const plan of plans) {
    const rows = plan.body.steps;
    assert.equal(rows.length, 6);
    assert.deepEqual(rows.filter(row => !row.input.loras).map(row => row.input.seed), [481, 932]);
    const { seed, loras, ...reference } = rows[0].input;
    for (const { name, input: { seed, loras, ...settings } } of rows) {
      assert.deepEqual(settings, reference);
      assert.equal(plan.stepEvidence[name].trial.seed, seed);
      assert.ok(loras === undefined || Object.values(loras)[0] === 0.8);
    }
    assert.equal(reference.width, 1024);
    assert.equal(reference.height, 1024);
    assert.doesNotMatch(JSON.stringify(plan.body), /"\$ref"/u);
  }
});

test('confirmation enforces one receipt per study stage and the total across paginated private history', async () => {
  const [plan] = matchedStillPlans(await linkedSetup(), studyId);
  const archived = (stage, total, operationId = 'fixture-' + stage, status = 'succeeded') => ({
    study: { id: studyId, stage }, quote: { total, authorFee: 0 }, operationId, status, workflowId: 'server-' + stage,
  });
  const budget = { entries: [archived('portrait', 77)], cursor: 'last' };
  let next = { entries: [archived('setup', 1)], cursor: null };
  let writes = 0;
  let submits = 0;
  const journal = { read: async () => null, listHistory: async ({ cursor }) => cursor ? next : budget, write: async () => { writes++; } };
  const price = { status: 'pending', cost: { total: 23, authorFee: 0 } };
  const client = { estimate: async () => price, submit: async () => {
    submits++;
    return { ...price, workflowId: 'server-confirmed' };
  } };
  const session = createWorkflowSession({ client, journal, origin, operationId: () => 'fixture-confirmed' });
  await session.prepare(plan, plan.sources);
  await assert.rejects(session.confirm(), /over 100 Buzz/u);
  assert.equal(submits, 0);
  assert.equal(writes, 0);
  next = { entries: [archived('scene', 0)], cursor: null };
  await session.prepare(plan, plan.sources);
  await assert.rejects(session.confirm(), /already has a receipt/u);
  assert.equal(submits, 0);
  assert.equal(writes, 0);
  next = { entries: [archived('portrait', 77)], cursor: null };
  assert.equal(studySpending(plan.study, [...budget.entries, ...next.entries]).total, 77);
  await session.prepare(plan, plan.sources);
  await session.confirm();
  assert.equal(submits, 1);
  assert.equal(writes, 2);
  assert.equal(session.state().run.projectCostLimited, true);
});

test('only the signed per-step image satisfies a trial and the URL stays out of receipts and export', async () => {
  const [plan] = matchedStillPlans(await linkedSetup(), studyId);
  const { name, $type } = plan.body.steps[0];
  const step = { name, $type, ...plan.stepEvidence[name] };
  const run = workflowRecord({ schema: 1, origin, operationId: 'test', createdAt: 1, bodyHash: 'a'.repeat(64),
    status: 'succeeded', workflowId: 'server-trial', title: plan.title, quote: { total: 23, authorFee: 0 },
    study: plan.study, sources: plan.sources, steps: [step] }, origin);
  const signed = 'https://orchestration-new.civitai.com/v2/consumer/blobs/grit.jpg?sig=private-test&exp=1000';
  const poll = url => researchOutput({ imageUrls: [signed], steps: [{ name, $type, status: 'succeeded', imageUrls: [url] }] }, run);
  for (const wrong of ['https://another.example/grit.jpg?sig=private-test&exp=1000',
    'https://orchestration-new.civitai.com/v2/consumer/blobs/grit.jpg',
    'https://orchestration-new.civitai.com/v2/consumer/files/grit.jpg?sig=private-test&exp=1000']) {
    assert.equal(workflowDelivery(run, poll(wrong)).resolved, 0);
  }
  const delivered = poll(signed);
  assert.equal(workflowDelivery(run, delivered).resolved, 1);
  assert.match(workflowReportMarkdown([{ run, snapshot: delivered }]), /Seed 481/u);
  assert.doesNotMatch(workflowReportMarkdown([{ run, snapshot: delivered }]), /private-test/u);
  assert.doesNotMatch(JSON.stringify(run), /private-test/u);
});

test('shot list binds a timed caption to its video and cue, with only full-clip evidence shared across shots', () => {
  const video = { id: 9, title: 'Train arrival', link: origin + '/images/9', video: true,
    stream: 'https://image.civitai.com/test/original.mp4', preview: 'https://image.civitai.com/test/poster.jpg' };
  const source = shotSources({ phase: 'complete', context, result: { reference: video }, groups: { videos: [video] } })[0];
  assert.equal(source.id, 9);
  assert.equal(shotSources({ phase: 'complete', context, result: { reference: { ...video, link: 'https://civitai.com/images/9' } } }).length, 0);
  const first = normalizeShot({ sourceAt: 2, duration: 4.875, length: 4, notes: 'Fade in.' }, source);
  const second = normalizeShot({ sourceAt: 3, duration: 4.875, length: 2 }, source);
  assert.equal(normalizeShot({ sourceAt: 4.875, duration: 4.875 }, source).sourceAt, null);
  assert.equal(normalizeShot({ sourceAt: 239.999 }, source).sourceAt, null);
  const [full, cue] = shotAnalysisPlans(first);
  assert.equal(full.shot.seconds, undefined);
  assert.equal(cue.shot.seconds, 2);
  assert.equal(cue.body.steps.at(-2).input.startTime, 2);
  assert.match(JSON.stringify(cue.body.steps.at(-1).input), /"\$ref":"shot_frame"/u);
  const report = shotListMarkdown([first, second], [{ link: source.link, seconds: 2, label: 'Cue description', lines: ['At the first cue.'] },
    { link: source.link, label: 'Whole clip', lines: ['Across the recording.'] }]);
  assert.match(report, /Edit 0:04\.0–0:06\.0/u);
  assert.equal(report.match(/At the first cue/gu).length, 1);
  assert.equal(report.match(/Across the recording/gu).length, 2);
});

test('an exact public video link opens the shot tool without first searching Videos', async () => {
  const stream = 'https://image.civitai.com/test/original.mp4';
  const fetcher = async input => {
    const url = new URL(input);
    assert.equal(url.pathname, '/api/v1/images');
    assert.equal(url.searchParams.get('imageId'), '9');
    return Response.json({ items: [{ id: 9, type: 'video', nsfwLevel: 1, username: 'Director', url: stream }] });
  };
  const result = await discover(context, { scope: 'all', query: origin + '/images/9' }, { fetcher });
  const [source] = shotSources({ phase: 'complete', context, result });
  assert.equal(source.link, origin + '/images/9');
  assert.equal(source.title, 'Video by Director');
  assert.equal(source.stream, stream);
});
