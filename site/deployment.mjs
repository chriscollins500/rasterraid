import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { SITE_ORIGINS } from '../src/catalog.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const routesWithLauncher = ['guide/index.html', 'releases/index.html'];
export const launchTargets = app => SITE_ORIGINS.map(origin => origin + '/apps/run/' + app);
export const describeFile = bytes => ({ bytes: bytes.length, sha256: sha256(bytes) });
export const fileSetDigest = files => sha256(JSON.stringify(files, null, 2) + '\n');

export function checkLaunchTargets(html, app, page) {
  const links = [...html.matchAll(/<a\b[^>]*\shref="([^"]+)"/gu)].map(([, href]) => href);
  for (const target of launchTargets(app)) {
    assert.equal(links.filter(href => href === target).length, 1,
      page + ' must link once to ' + target);
  }
}

export function makeDeployment(site, output) {
  const files = Object.fromEntries(
    [...output.keys()].sort().filter(path => path !== '.nojekyll')
      .map(path => [path, describeFile(output.get(path))]),
  );
  return {
    schema: 1,
    url: site.canonical,
    release: {
      app: site.app,
      version: site.version,
      checkedOn: site.liveVerified,
      ...site.liveBundle,
    },
    files,
    digest: fileSetDigest(files),
  };
}

export function checkHostedProof(release, report) {
  assert.ok(report?.verified === true && report.sameListing === true && report.sameSubmission === true,
    'Provide a passing RasterRaid verify:hosted receipt');
  assert.equal(report.app, release.app, 'Hosted proof belongs to a different app');
  assert.equal(report.expected?.version, release.version, 'Pages advertises a stale hosted version');
  assert.equal(report.expected.snapshotSha256, release.snapshotSha256,
    'Pages and the hosted proof name different bundle digests');
  assert.equal(report.expected.assets, release.assets, 'Pages and the hosted proof name different asset counts');
  assert.ok(report.assets?.matched && report.assets.snapshotSha256 === release.snapshotSha256 &&
    report.assets.matchedAssets === release.assets, 'Hosted runtime assets do not match the release');
  assert.ok(Number.isFinite(Date.parse(report.checkedAt)), 'Hosted proof must record when it ran');
  assert.ok(Array.isArray(report.hosts), 'Hosted proof must list its checked domains');
  assert.deepEqual(report.hosts.map(host => host.origin).sort(), [...SITE_ORIGINS].sort(),
    'The hosted proof must cover both supported domains');
  for (const host of report.hosts) {
    assert.ok(host.expectedVersionServing && host.serving?.version === release.version &&
      host.serving.status === 'approved' && host.listing.state === 'listed',
    'Hosted release or listing is unavailable on ' + host.origin);
    assert.equal(host.serving.reportedSourceCommit, release.sourceCommit,
      'Hosted source revision differs on ' + host.origin);
    assert.equal(host.serving.reportedSourceDirty, false, 'Hosted source was dirty on ' + host.origin);
  }
}
