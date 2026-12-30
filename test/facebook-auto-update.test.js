import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runAutoUpdate } from '../src/facebook/auto-update.js';

function makeTarball({ cliSource, dependencies = { fflate: '^0.8.4', playwright: '^1.66.1' } }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'scrubber-update-src-'));
  const top = path.join(root, 'fake-repo-main');
  mkdirSync(path.join(top, 'src', 'facebook'), { recursive: true });
  writeFileSync(path.join(top, 'package.json'), JSON.stringify({ dependencies }, null, 2));
  writeFileSync(path.join(top, 'src', 'facebook', 'cli.js'), cliSource);
  writeFileSync(
    path.join(top, 'src', 'facebook', 'auto-update.js'),
    '// updated updater\nexport const updated = true;\n'
  );
  const archive = path.join(root, 'update.tar.gz');
  const tar = spawnSync('/usr/bin/tar', ['-czf', archive, '-C', root, 'fake-repo-main'], {
    encoding: 'utf8',
  });
  assert.equal(tar.status, 0, tar.stderr);
  const buffer = readFileSync(archive);
  rmSync(root, { recursive: true, force: true });
  return buffer;
}

function fakeFetch({ sha, archive, dependencies }) {
  let downloads = 0;
  const impl = async (url, options = {}) => {
    const textUrl = String(url);
    if (textUrl.includes('api.github.com/repos/')) {
      if (options.headers?.['If-None-Match'] === 'etag-1') {
        return { status: 304, ok: false, headers: new Headers({ etag: 'etag-1' }) };
      }
      return {
        status: 200,
        ok: true,
        headers: new Headers({ etag: 'etag-1' }),
        json: async () => ({ sha }),
      };
    }
    if (textUrl.includes('archive/refs/heads/')) {
      downloads += 1;
      const buffer = archive ?? makeTarball({ cliSource: '// v2\n', dependencies });
      return {
        status: 200,
        ok: true,
        arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
      };
    }
    throw new Error(`Unexpected fetch: ${textUrl}`);
  };
  impl.downloads = () => downloads;
  return impl;
}

function makeProject() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'scrubber-update-project-'));
  mkdirSync(path.join(root, 'project', 'src', 'facebook'), { recursive: true });
  mkdirSync(path.join(root, 'project', 'node_modules', 'fflate'), { recursive: true });
  writeFileSync(path.join(root, 'project', 'node_modules', 'fflate', 'index.js'), '// keep\n');
  writeFileSync(
    path.join(root, 'project', 'package.json'),
    JSON.stringify({ dependencies: { fflate: '^0.8.4', playwright: '^1.66.1' } }, null, 2)
  );
  writeFileSync(path.join(root, 'project', 'src', 'facebook', 'cli.js'), '// v1\n');
  mkdirSync(path.join(root, 'project', 'nightly-state'), { recursive: true });
  return {
    projectRoot: path.join(root, 'project'),
    dataDir: path.join(root, 'data'),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test('auto-update swaps the managed src folder and preserves node_modules', async () => {
  const env = makeProject();
  try {
    const sha = 'a'.repeat(40);
    const fetchImpl = fakeFetch({ sha });
    const result = await runAutoUpdate({
      repo: 'Dayzix/discount-boise-scrubber',
      branch: 'main',
      projectRoot: env.projectRoot,
      dataDir: env.dataDir,
      fetchImpl,
      logger: () => {},
    });
    assert.equal(result.status, 'updated');
    assert.equal(result.sha, sha);
    assert.equal(readFileSync(path.join(env.projectRoot, 'src', 'facebook', 'cli.js'), 'utf8'), '// v2\n');
    assert.ok(existsSync(path.join(env.projectRoot, 'node_modules', 'fflate', 'index.js')));
    const state = JSON.parse(readFileSync(path.join(env.dataDir, 'updater-state.json'), 'utf8'));
    assert.equal(state.lastSha, sha);
    assert.equal(fetchImpl.downloads(), 1);

    const second = await runAutoUpdate({
      repo: 'Dayzix/discount-boise-scrubber',
      branch: 'main',
      projectRoot: env.projectRoot,
      dataDir: env.dataDir,
      fetchImpl,
      logger: () => {},
    });
    assert.equal(second.status, 'up-to-date');
    assert.equal(fetchImpl.downloads(), 1);
  } finally {
    env.cleanup();
  }
});

test('auto-update skips dependency changes and running nights safely', async () => {
  const env = makeProject();
  try {
    const sha = 'b'.repeat(40);
    const changedDeps = fakeFetch({ sha, dependencies: { fflate: '^0.8.4', playwright: '^2.0.0' } });
    const blocked = await runAutoUpdate({
      repo: 'Dayzix/discount-boise-scrubber',
      branch: 'main',
      projectRoot: env.projectRoot,
      dataDir: env.dataDir,
      fetchImpl: changedDeps,
      logger: () => {},
    });
    assert.equal(blocked.status, 'skipped-dependencies');
    assert.equal(readFileSync(path.join(env.projectRoot, 'src', 'facebook', 'cli.js'), 'utf8'), '// v1\n');
    const state = JSON.parse(readFileSync(path.join(env.dataDir, 'updater-state.json'), 'utf8'));
    assert.equal(state.blockedSha, sha);

    writeFileSync(path.join(env.projectRoot, 'nightly-state', 'run.lock'), String(process.pid));
    const skipped = await runAutoUpdate({
      repo: 'Dayzix/discount-boise-scrubber',
      branch: 'main',
      projectRoot: env.projectRoot,
      dataDir: env.dataDir,
      fetchImpl: fakeFetch({ sha: 'c'.repeat(40) }),
      logger: () => {},
    });
    assert.equal(skipped.status, 'skipped-running');
    rmSync(path.join(env.projectRoot, 'nightly-state', 'run.lock'), { force: true });
  } finally {
    env.cleanup();
  }
});
