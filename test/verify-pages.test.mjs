import assert from 'node:assert/strict';
import { test } from 'node:test';
import { site } from '../site/content.mjs';
import { checkLaunchTargets, launchTargets, makeDeployment } from '../site/deployment.mjs';
import { verifyPages } from '../site/verify-pages.mjs';

const base = 'http://127.0.0.1:4176/rasterraid/';
const files = new Map([
  ['index.html', Buffer.from('<h1>RasterRaid</h1>')],
  ['404.html', Buffer.from('Choose a documented route')],
  ['assets/site.css', Buffer.from('body { margin: 0; }')],
]);
const deployment = makeDeployment(site, files);
const manifest = Buffer.from(JSON.stringify(deployment));
const release = deployment.release;

function proof() {
  return {
    app: site.app, verified: true, sameSubmission: true, sameListing: true, checkedAt: '2026-11-28T16:00:00Z',
    expected: { version: release.version, assets: release.assets, snapshotSha256: release.snapshotSha256 },
    hosts: launchTargets(site.app).map(target => ({
      origin: new URL(target).origin, expectedVersionServing: true, listing: { state: 'listed' },
      serving: { status: 'approved', version: release.version,
        reportedSourceCommit: release.sourceCommit, reportedSourceDirty: false },
    })),
    assets: { matched: true, matchedAssets: release.assets, snapshotSha256: release.snapshotSha256 },
  };
}

function responses(manifestBytes, { skip } = {}) {
  const checked = [];
  const fetcher = async (url, options) => {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(url.origin, new URL(base).origin);
    assert.ok(url.pathname.startsWith('/rasterraid/'));
    const name = url.pathname.slice('/rasterraid/'.length) || 'index.html';
    checked.push(name);
    const body = name === 'deployment.json' ? manifestBytes : files.get(name);
    const status = name === skip || name === '404.html' ? 404 : 200;
    return new Response(name === skip ? 'Missing' : body, { status });
  };
  return { fetcher, checked };
}

test('checks exact bytes through the project prefix and the current hosted build proof', async () => {
  const { fetcher, checked } = responses(manifest);
  const result = await verifyPages(base, manifest, { fetcher, hostedProof: proof() });
  assert.equal(result.files, 3);
  assert.equal(result.digest, deployment.digest);
  assert.deepEqual(checked.sort(), [...files.keys(), 'deployment.json'].sort());
});

test('rejects a self-consistent site that still advertises the older live version', async () => {
  const stale = Buffer.from(JSON.stringify(makeDeployment({ ...site, version: '0.0.4' }, files)));
  const { fetcher, checked } = responses(stale);
  await assert.rejects(verifyPages(base, stale, { fetcher, hostedProof: proof() }), /stale hosted version/u);
  assert.deepEqual(checked, []);
});

test('rejects a missing served asset and a same-length change to the page', async () => {
  await assert.rejects(verifyPages(base, manifest, responses(manifest, { skip: 'assets/site.css' })),
    /assets\/site\.css returned HTTP 404/u);
  const { fetcher } = responses(manifest);
  await assert.rejects(verifyPages(base, manifest, {
    fetcher: (url, options) => url.href === base
      ? new Response('<h1>RasterRain</h1>') : fetcher(url, options),
  }), /index\.html has a different SHA-256/u);
});

test('requires both native launch targets and restricts network reads to the configured site prefix', async () => {
  const links = launchTargets(site.app).map(url => '<a href="' + url + '">Open</a>').join(' ');
  checkLaunchTargets(links, site.app, 'guide');
  assert.throws(() => checkLaunchTargets(links.replace('civitai.red/apps/run/rasterraid',
    'civitai.red/apps/dev/rasterraid'), site.app, 'guide'), /civitai\.red\/apps\/run\/rasterraid/u);
  const { fetcher, checked } = responses(manifest);
  await assert.rejects(verifyPages('http://127.0.0.1:4176/wrong/', manifest, { fetcher }), /prefix/u);
  assert.deepEqual(checked, []);
});
