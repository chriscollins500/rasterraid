import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { verifyPages } from './verify-pages.mjs';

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

try {
  const [address, flag, extra] = process.argv.slice(2);
  assert.ok(address && !extra && (!flag || flag === '--hosted' && !process.stdin.isTTY),
    'Usage: node site/verify.mjs <site URL or --published> [--hosted < hosted-proof.json]');
  const manifest = await readFile(new URL('../docs/deployment.json', import.meta.url));
  const hostedProof = flag === '--hosted' ? await inputProof() : undefined;
  console.log(JSON.stringify(await verifyPages(address, manifest, { hostedProof }), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
