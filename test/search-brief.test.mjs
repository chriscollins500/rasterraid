import assert from 'node:assert/strict';
import test from 'node:test';
import { quickSearchIntent, resolveSearchAction } from '../src/search-intent.mjs';
import { discoverReport } from '../src/report.mjs';
import { createReportRecovery } from '../src/report-recovery.mjs';
import { reportResearchPlans } from '../src/report-research.mjs';
import { appEstimateBody } from '../src/quotes.mjs';
import { createWorkflowSimulation, SIMULATION_WORKFLOWS } from '../mock/workflows.mjs';

const query = 'Find a free SDXL linocut LoRA, show me black-and-white examples, and give me a ComfyUI setup guide';
const origin = 'https://civitai.red';
const context = { origin, hosted: true, token: 'test', signedIn: true, viewerUserId: 7, scopes: [], browsingLevel: 3 };
const filters = resolveSearchAction({ scope: 'all', query }, quickSearchIntent(query)).filters;
const imageUrl = id => 'https://image.civitai.com/brief/' + id + '.jpeg';
const preview = id => ({ id, link: origin + '/images/' + id, preview: imageUrl(id), associated: [], recorded: [] });
const candidate = (id, imageIds) => ({ id, modelId: id + 10000, model: 'Linocut ' + id, version: 'V1',
  link: origin + '/models/' + (id + 10000) + '?modelVersionId=' + id,
  base: 'SDXL 1.0', type: 'LORA', downloadAccess: 'free', examples: imageIds.map(preview) });
const modelResult = () => ({ scope: 'models', candidates: [candidate(1, [90, 91]), candidate(2, [92])], related: {}, flows: [] });
const articleResult = () => ({ scope: 'articles', candidates: [], related: { articles: [
  { id: 44, title: 'ComfyUI installation guide', summary: 'Setup requirements', link: origin + '/articles/44' },
] }, flows: [] });
const media = (id, versionId, prompt) => ({ id, type: 'image', url: imageUrl(id), browsingLevel: 1,
  meta: { prompt, steps: 22, civitaiResources: [{ modelVersionId: versionId, type: 'lora', weight: 0.8 }] } });
const article = { id: 44, title: 'ComfyUI installation guide', status: 'Published', availability: 'Public', nsfwLevel: 1,
  content: '<p>Before installing ComfyUI, install Python. Check node requirements and download the needed dependencies first.</p>' };

test('mixed and specialized search intents route safely and preserve explicit filters', () => {
  const action = quickSearchIntent(query);
  assert.deepEqual(action.brief, { subject: 'linocut', filters: { baseModel: 'SDXL 1.0', resourceType: 'LORA', downloadAccess: 'free' },
    guide: true, tool: 'ComfyUI', examples: true, appearance: 'black-and-white', sources: ['models', 'articles', 'gallery'] });
  assert.equal(filters.reportType, 'brief');
  assert.equal(filters.query, query);
  assert.deepEqual(resolveSearchAction({ scope: 'all', query, baseModel: 'SD 1.5' }, action), { conflict: 'baseModel' });
  assert.equal(quickSearchIntent('Find models for carved block prints with an example and installation guide').brief.subject, 'carved block prints');
  assert.equal(quickSearchIntent('Buscar LoRAs SDXL para acuarela con ejemplos').brief.subject, 'acuarela');
  assert.equal(quickSearchIntent('Find LoRAs for linocut without engraving with examples').brief.filters.exclude, 'engraving');
  assert.equal(quickSearchIntent('Find 3D models of robots').scope, 'assets3d');
  assert.equal(quickSearchIntent('Find challenges for miniature painting').query, 'miniature painting');
  for (const ordinary of ['DreamShaper', 'Realistic Vision', '水彩画', 'Find videos of linocut', 'https://civitai.red/models/123']) {
    assert.equal(quickSearchIntent(ordinary), null);
  }
});

test('brief emits verified models first and matches pictures and setup to exact version IDs', async () => {
  const guides = Promise.withResolvers();
  const modelVisible = Promise.withResolvers();
  async function discoverSource(_viewer, source, options) {
    if (source.scope === 'articles') return guides.promise;
    assert.equal(source.scope, 'models');
    assert.deepEqual([source.query, source.baseModel, source.resourceType, source.downloadAccess], ['linocut', 'SDXL 1.0', 'LORA', 'free']);
    assert.equal(options.catalogOnly, true);
    return modelResult();
  }
  const final = discoverReport(context, filters, { discoverSource, onCheckpoint(checkpoint) {
    const result = checkpoint().report;
    if (result.brief.matches.length && result.rails.find(rail => rail.scope === 'articles').status === 'waiting') modelVisible.resolve(result);
  }, fetcher(url) {
    if (url.pathname === '/api/v1/blocks/images') {
      assert.deepEqual(url.searchParams.get('ids').split(','), ['90', '91', '92']);
      return Response.json({ items: [
        media(90, 100, 'linocut drawing'), media(91, 1, 'a black and white linocut'), media(92, 200, 'colored linocut'),
        media(93, 2, 'withheld and unrequested'),
      ] });
    }
    assert.equal(url.pathname, '/api/v1/articles/44');
    return Response.json(article);
  } });
  const early = await modelVisible.promise;
  assert.equal(early.brief.matches[0].picture, null);
  guides.resolve(articleResult());
  const result = await final;
  const [first, second] = result.report.brief.matches;
  assert.deepEqual([first.picture.id, first.picture.briefBasis, first.picture.briefPromptMatch], [91, 'recorded', true]);
  assert.deepEqual(first.picture.briefSetup.weights, [0.8]);
  assert.deepEqual(second.picture.briefSetup.dependencies, [200]);
  assert.equal(second.picture.briefBasis, 'catalog');
  assert.equal(result.report.brief.guides[0].link, origin + '/articles/44');
  assert.match(result.report.brief.guides[0].passage.excerpt, /install Python/u);
  assert.ok(!result.related.gallery.some(item => item.id === 93));
  const [plan] = reportResearchPlans(result.report, { versionIds: new Set([2]), referenceLink: first.picture.link });
  const steps = appEstimateBody(plan).steps;
  assert.deepEqual(steps.map(step => step.$type), ['multimodalEmbedding', 'multimodalEmbedding', 'chatCompletion']);
  assert.equal(steps[0].input.imageUrl, imageUrl(91));
  assert.equal(steps[1].input.imageUrl, imageUrl(92));
  assert.deepEqual(plan.similarity.targets.map(item => item.link), [second.picture.link]);
  const facts = JSON.parse(steps.at(-1).input.messages[1].content);
  assert.deepEqual(facts.picks.map(item => item.link), [second.link]);
  assert.equal(facts.picks[0].relationship, 'catalog');
  assert.match(steps.at(-1).input.messages[0].content, /avoid promises of identical results/u);
  let now = 1_000;
  const simulate = createWorkflowSimulation({ now: () => now });
  const body = appEstimateBody(plan);
  assert.equal(simulate('POST', SIMULATION_WORKFLOWS + 'estimate', { body }).status, 200);
  const run = simulate('POST', SIMULATION_WORKFLOWS + 'submit', { body, idempotencyKey: 'brief-simulation' }).body.snapshot;
  now += 2_000;
  const resultSnapshot = simulate('POST', SIMULATION_WORKFLOWS + 'poll', { workflowId: run.workflowId }).body.snapshot;
  assert.equal(resultSnapshot.status, 'succeeded');
  assert.equal(resultSnapshot.steps.filter(step => step.status === 'succeeded').length, 3);
});

test('retrying articles retains completed models and a separate failed example check', async () => {
  const recovery = createReportRecovery(context, filters, null);
  const calls = { models: 0, articles: 0, gallery: 0 };
  async function discoverSource(_viewer, source) {
    const count = ++calls[source.scope];
    if (source.scope === 'models') return modelResult();
    if (count === 1) throw Object.assign(new Error('Article source unavailable'), { status: 503 });
    return articleResult();
  }
  const run = retryScope => {
    const attempt = recovery.begin({ discoverSource, retryScope });
    return discoverReport(context, filters, { discoverSource, briefSource: attempt.briefSource, fetcher(url) {
      if (url.pathname === '/api/v1/blocks/images') {
        calls.gallery++;
        return Response.json({ error: 'Service temporarily unavailable' }, { status: 503 });
      }
      return Response.json(article);
    } });
  };
  const initial = await run();
  assert.deepEqual(calls, { models: 1, articles: 1, gallery: 1 });
  assert.deepEqual(initial.report.rails.filter(row => row.retryable).map(row => row.scope), ['articles', 'gallery']);
  const fixed = await run('articles');
  assert.deepEqual(calls, { models: 1, articles: 2, gallery: 1 });
  assert.equal(fixed.report.brief.guides.length, 1);
  assert.deepEqual(fixed.report.rails.filter(row => row.retryable).map(row => row.scope), ['gallery']);
  assert.deepEqual(fixed.candidates, initial.candidates);
});

test('a prompt guide cannot stand in for requested installation instructions', async () => {
  const request = 'Find models for carved block prints with an installation guide';
  const routed = resolveSearchAction({ scope: 'all', query: request }, quickSearchIntent(request)).filters;
  const calls = [];
  const result = await discoverReport(context, routed, {
    discoverSource(_viewer, source) {
      if (source.scope === 'models') return modelResult();
      calls.push(source.query);
      if (source.query === 'install models') return articleResult();
      return { ...articleResult(), related: { articles: [{
        id: 45, title: 'Drawing model prompt guide', summary: 'Useful phrases for carved block prints',
        link: origin + '/articles/45',
      }] } };
    },
    fetcher(url) {
      assert.equal(url.pathname, '/api/v1/articles/44');
      return Response.json(article);
    },
  });
  assert.deepEqual(calls, ['carved block prints setup', 'carved block prints guide', 'install models']);
  assert.deepEqual(result.report.brief.guides.map(item => [item.link, item.general]), [[origin + '/articles/44', true]]);
});
