import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curlArgs, registryOf } from '../registry-auth.mjs';

const D = 'f24dc7cf534329794272e0b2cefbc37c935327f56a00344f2660ed0dedc92baf';

test('a ghcr.io blob gets a bearer token, a manifest the OCI Accept header too', () => {
  const seen = [];
  const token = (repo) => {
    seen.push(repo);
    return 'T';
  };
  assert.deepEqual(curlArgs(`https://ghcr.io/v2/kido-sh/darwin/blobs/sha256:${D}`, token), ['-H', 'Authorization: Bearer T']);
  const manifest = curlArgs(`https://ghcr.io/v2/kido-sh/darwin/manifests/sha256:${D}`, token);
  assert.deepEqual(manifest.slice(0, 2), ['-H', 'Authorization: Bearer T']);
  assert.match(manifest[3], /^Accept: application\/vnd\.oci\.image\.manifest\.v1\+json/);
  assert.deepEqual(seen, ['kido-sh/darwin', 'kido-sh/darwin']);
});

test('anything but a ghcr.io digest url gets nothing and asks for no token', () => {
  const token = () => assert.fail('no token for this url');
  for (const url of [
    'https://github.com/kido-sh/darwin/archive/dc29ad63f457a6e148d134356679f4feb6b27584.tar.gz',
    'https://ghcr.io/v2/kido-sh/darwin/manifests/latest',
    `https://ghcr.io/v2/kido-sh/darwin/blobs/sha256:${D}x`,
    `http://ghcr.io/v2/kido-sh/darwin/blobs/sha256:${D}`,
    `https://ghcr.io.example/v2/kido-sh/darwin/blobs/sha256:${D}`,
  ]) {
    assert.equal(registryOf(url), null, url);
    assert.deepEqual(curlArgs(url, token), [], url);
  }
});
