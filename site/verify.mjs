import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { site } from './content.mjs';
import { checkHostedProof, describeFile, fileSetDigest } from './deployment.mjs';

const pathPattern = /^[a-z\d_-]+(?:\.[a-z\d_-]+)*(?:\/[a-z\d_-]+(?:\.[a-z\d_-]+)*)*$/iu;
const digestPattern = /^[a-f\d]{64}$/u;

function targetUrl(address) {
  const url = new URL(address === '--published' ? site.canonical : address);
  if (url.href === site.canonical) return url;
  const loopback = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  assert.ok(loopback && url.pathname === new URL(site.canonical).pathname && !url.search &&
    !url.hash && !url.username && !url.password, 'Use the published site or a loopback URL with the /rasterraid/ prefix');
  return url;
}

async function verifyFile(base, path, entry, fetcher) {
  const route = path.replace(/(^|\/)index\.html$/u, '$1');
  const url = new URL(route, base);
  const reply = await fetcher(url, { redirect: 'error', credentials: 'omit', cache: 'no-store',
    signal: AbortSignal.timeout(12_000) });
  if (reply.status !== 200 && !(path === '404.html' && reply.status === 404)) {
    await reply.body?.cancel();
    throw Error(path + ' returned HTTP ' + reply.status);
  }
  const digest = createHash('sha256');
  let length = 0;
  for await (const bytes of reply.body ?? []) {
    length += bytes.length;
    assert.ok(length <= entry.bytes, path + ' exceeds the expected size');
    digest.update(bytes);
  }
  assert.equal(length, entry.bytes, path + ' has a different size');
  assert.equal(digest.digest('hex'), entry.sha256, path + ' has a different SHA-256');
}

export async function verifyPages(address, manifestBytes, { fetcher = fetch, hostedProof } = {}) {
  const base = targetUrl(address);
  const deployment = JSON.parse(manifestBytes);
  assert.equal(deployment.schema, 1, 'Unsupported Pages manifest schema');
  assert.equal(deployment.url, site.canonical, 'Manifest belongs to a different site');
  assert.equal(deployment.release?.app, site.app, 'Manifest belongs to a different app');
  assert.equal(fileSetDigest(deployment.files), deployment.digest, 'Invalid Pages file-set digest');
  const files = Object.entries(deployment.files);
  assert.ok(files.length && files.every(([path, file]) => pathPattern.test(path) && path !== 'deployment.json' &&
    Number.isSafeInteger(file?.bytes) && file.bytes >= 0 && digestPattern.test(file.sha256)),
  'Invalid entry in the Pages file manifest');
  if (hostedProof) checkHostedProof(deployment.release, hostedProof);
  await verifyFile(base, 'deployment.json', describeFile(manifestBytes), fetcher);
  for (let index = 0; index < files.length; index += 4) {
    await Promise.all(files.slice(index, index + 4)
      .map(([path, entry]) => verifyFile(base, path, entry, fetcher)));
  }
  return {
    url: base.href,
    release: deployment.release,
    digest: deployment.digest,
    files: files.length,
    ...(hostedProof && { hostedCheckedAt: hostedProof.checkedAt }),
  };
}

async function inputProof() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    assert.ok(bytes <= 262_144, 'Hosted proof exceeds 256 KiB');
    chunks.push(chunk);
  }
  const proof = JSON.parse(Buffer.concat(chunks));
  assert.ok(proof && typeof proof === 'object', 'Expected the verification receipt on stdin');
  return proof;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [address, flag, extra] = process.argv.slice(2);
    assert.ok(address && !extra && (!flag || flag === '--hosted' && !process.stdin.isTTY),
      'Usage: node site/verify.mjs <site URL or --published> [--hosted < hosted-proof.json]');
    const manifest = await readFile(new URL('../docs/deployment.json', import.meta.url));
    const hostedProof = flag ? await inputProof() : undefined;
    console.log(JSON.stringify(await verifyPages(address, manifest, { hostedProof }), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
