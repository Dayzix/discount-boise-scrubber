import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  STATUS_COULD_NOT_READ,
  STATUS_NEEDS_REVIEW,
  STATUS_NO_COMMENTS,
  STATUS_OK,
} from '../src/auction.js';
import { formatBoiseDateKey, parseClosingTime } from '../src/time.js';

const execFileAsync = promisify(execFile);
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function runDemo(args, { env = process.env } = {}) {
  return execFileAsync(process.execPath, ['src/demo.js', ...args], {
    cwd: PROJECT_ROOT,
    timeout: 120_000,
    env,
  });
}

async function makeTempDir() {
  return mkdtemp(path.join(os.tmpdir(), 'auction-close-cli-'));
}

test('demo CLI defaults to the 10:00 p.m. Boise cutoff and writes a verified daily CSV', async () => {
  const tempDir = await makeTempDir();

  try {
    const { stdout, stderr } = await runDemo(['--out-dir', tempDir]);

    assert.equal(stderr, '');
    assert.match(stdout, /Closing time \(Boise\): \d{4}-\d{2}-\d{2} 22:00:00 (MST|MDT)/);
    const dateMatch = stdout.match(/Report date \(Boise\): (\d{4}-\d{2}-\d{2})/);
    assert.ok(dateMatch, 'expected a Boise report date');
    const reportDate = dateMatch[1];

    assert.match(
      stdout,
      /Demo posts: 300 fake auction posts \(288 unique lots, 12 duplicate posts skipped\)/,
    );
    assert.match(
      stdout,
      /Scenario coverage: 116 standard, 50 out-of-order comments, 24 at-closing comments, 40 after-closing comments, 28 no-comment lots \(20 empty, 8 late-only\), 14 missing timestamps, 16 failed loads, 12 duplicate posts/,
    );
    assert.match(stdout, /Verification: PASS - 288\/288 unique lots appear exactly once/);
    assert.match(
      stdout,
      /Status counts \(kept separate\): OK 230 \| No comments\. 28 \| Couldn’t read\. 16 \| Needs review\. 14/,
    );
    assert.match(stdout, /Sample report \(12 of 288 rows from the daily CSV\):/);
    assert.match(stdout, /Review notes \(5 of 30\):/);
    assert.match(stdout, /Run time: \d+\.\d{2}s/);

    const expectedPath = path.join(tempDir, `auction-close-${reportDate}.csv`);
    assert.ok(stdout.includes(`Daily CSV saved to: ${expectedPath}`));
    assert.deepEqual(await readdir(tempDir), [`auction-close-${reportDate}.csv`]);

    const csv = await readFile(expectedPath, 'utf8');
    const lines = csv.trimEnd().split('\n');
    assert.equal(lines.length, 289);
    assert.equal(lines[0], 'post_url,title,lot_number,latest_commenter,comment_time,status');
    assert.equal(csv.includes('-duplicate'), false);

    const rows = lines.slice(1).map((line) => {
      const fields = line.split(',');
      assert.equal(fields.length, 6);
      return fields;
    });
    const lots = rows.map((fields) => fields[2]);
    assert.equal(lots.length, 288);
    assert.equal(new Set(lots).size, 288);

    const statusCounts = {};
    for (const fields of rows) {
      statusCounts[fields[5]] = (statusCounts[fields[5]] ?? 0) + 1;
    }
    assert.deepEqual(statusCounts, {
      [STATUS_OK]: 230,
      [STATUS_NO_COMMENTS]: 28,
      [STATUS_COULD_NOT_READ]: 16,
      [STATUS_NEEDS_REVIEW]: 14,
    });

    const csvRows = new Set(lines.slice(1));
    const sampleLines = stdout
      .split('\n')
      .filter((line) => /^http:\/\/127\.0\.0\.1:\d+\/posts\//.test(line));
    assert.equal(sampleLines.length, 12);
    for (const sampleLine of sampleLines) {
      assert.equal(csvRows.has(sampleLine), true);
    }
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('daily reports are date-stamped in Boise time and previous days are not overwritten', async () => {
  const tempDir = await makeTempDir();
  const dayOnePath = path.join(tempDir, 'auction-close-2026-12-26.csv');
  const dayTwoPath = path.join(tempDir, 'auction-close-2026-12-27.csv');

  try {
    const first = await runDemo(['--closing', '2026-12-26 22:00', '--out-dir', tempDir]);
    assert.match(first.stdout, /Closing time \(Boise\): 2026-12-26 22:00:00 MST/);
    assert.match(first.stdout, /Report date \(Boise\): 2026-12-26/);
    assert.ok(first.stdout.includes(`Daily CSV saved to: ${dayOnePath}`));

    const firstCsv = await readFile(dayOnePath, 'utf8');
    const firstStat = await stat(dayOnePath);
    await new Promise((resolve) => setTimeout(resolve, 25));

    const second = await runDemo(['--closing', '2026-12-28T05:00:00Z', '--out-dir', tempDir]);
    assert.match(second.stdout, /Closing time \(Boise\): 2026-12-27 22:00:00 MST/);
    assert.match(second.stdout, /Report date \(Boise\): 2026-12-27/);
    assert.ok(second.stdout.includes(`Daily CSV saved to: ${dayTwoPath}`));

    assert.deepEqual((await readdir(tempDir)).sort(), [
      'auction-close-2026-12-26.csv',
      'auction-close-2026-12-27.csv',
    ]);
    assert.equal(await readFile(dayOnePath, 'utf8'), firstCsv);
    assert.equal((await stat(dayOnePath)).mtimeMs, firstStat.mtimeMs);

    const secondCsv = await readFile(dayTwoPath, 'utf8');
    assert.equal(secondCsv.trimEnd().split('\n').length, 289);
    assert.notEqual(secondCsv, firstCsv);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('demo CLI supports --close-in and stays in Boise time when the host TZ differs', async () => {
  const tempDir = await makeTempDir();
  const before = Date.now();

  try {
    const { stdout } = await runDemo(['--close-in', '5m', '--out-dir', tempDir], {
      env: { ...process.env, TZ: 'Asia/Tokyo' },
    });
    const after = Date.now();

    const closingMatch = stdout.match(
      /Closing time \(Boise\): (\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}) (MST|MDT)/,
    );
    assert.ok(closingMatch, 'expected a Boise closing time');
    const closingAt = parseClosingTime(closingMatch[1]);

    assert.ok(closingAt.getTime() >= before + 5 * 60_000 - 1_000);
    assert.ok(closingAt.getTime() <= after + 5 * 60_000 + 1_000);

    const expectedName = `auction-close-${formatBoiseDateKey(closingAt)}.csv`;
    assert.deepEqual(await readdir(tempDir), [expectedName]);
    const csv = await readFile(path.join(tempDir, expectedName), 'utf8');
    assert.equal(csv.trimEnd().split('\n').length, 289);
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('demo CLI help and argument validation do not launch a browser', async () => {
  const help = await runDemo(['--help']);
  assert.match(help.stdout, /Default cutoff: 10:00 p\.m\. Boise time today/);
  assert.match(help.stdout, /auction-close-YYYY-MM-DD\.csv/);

  await assert.rejects(
    runDemo(['--close-in', '3m', '--closing', '2026-12-26 22:00']),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /Use either --close-in or --closing, not both/);
      return true;
    },
  );

  await assert.rejects(
    runDemo(['--out', 'a.csv', '--out-dir', 'out']),
    (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /Use either --out-dir or --out, not both/);
      return true;
    },
  );
});
