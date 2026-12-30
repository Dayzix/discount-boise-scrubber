import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deepseekJson, polishRowsWithDeepSeek } from '../src/deepseek.js';

const longTitleA =
  'Bedsure Checkered Fleece Throw Christmas Blanket Gift, Sage Green, 50"×60" Green Christmas Blanket, Couch/Sofa/Bed/Office, Lightweight Design';
const longTitleB =
  'SCITOO 11464 Alternator 12V 180A fit for Audi for Q7 3.6L 2009-2010 for Audi for Q7 4.2L 2009 |high output alternator|New Alternator';

function sampleRows() {
  return [
    {
      lot_number: 'Sun1',
      title: 'Bedsure Blanket',
      item_description: longTitleA,
      short_description: 'Bedsure Checkered Fleece Throw Christmas Blanket Gift',
    },
    {
      lot_number: 'Sun2',
      title: 'My favorite couch is sinking',
      item_description: 'My favorite couch is sinking',
      short_description: 'My favorite couch is sinking',
    },
    {
      lot_number: 'Sun3',
      title: 'SCITOO Alternator',
      item_description: longTitleB,
      short_description: 'SCITOO 11464 Alternator 12V 180A',
    },
  ];
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('polishRowsWithDeepSeek rewrites only long descriptions, caches hashed keys, and reuses cache', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'deepseek-test-'));
  const cachePath = path.join(dir, 'cache.json');
  let calls = 0;

  const fetchImpl = async (url, options) => {
    calls += 1;
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    assert.match(options.headers.Authorization, /^Bearer test-key$/);
    const body = JSON.parse(options.body);
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.response_format.type, 'json_object');
    const userMessage = body.messages.find((message) => message.role === 'user').content;
    const itemsJson = JSON.parse(userMessage.slice(userMessage.indexOf('Items JSON: ') + 12));
    const descriptions = {
      i0: 'Bedsure Checkered Fleece Throw Blanket, Sage Green',
      i1: 'SCITOO 11464 Alternator 12V 180A',
    };
    return jsonResponse({
      choices: [
        {
          message: {
            content: JSON.stringify({
              items: itemsJson.map((item) => ({ id: item.id, description: descriptions[item.id] })),
            }),
          },
        },
      ],
    });
  };

  try {
    const first = await polishRowsWithDeepSeek(sampleRows(), {
      apiKey: 'test-key',
      cachePath,
      fetchImpl,
    });

    assert.equal(calls, 1);
    assert.equal(first.applied, 2);
    assert.equal(first.cached, 0);
    assert.equal(first.attempted, 2);
    assert.equal(first.error, '');
    assert.equal(first.rows[0].short_description, 'Bedsure Checkered Fleece Throw Blanket, Sage Green');
    assert.equal(first.rows[0].description_source, 'deepseek');
    assert.equal(first.rows[1].short_description, 'My favorite couch is sinking');
    assert.equal(first.rows[1].description_source, undefined);
    assert.equal(first.rows[2].short_description, 'SCITOO 11464 Alternator 12V 180A');
    assert.equal(first.rows[2].description_source, 'deepseek');

    const cacheText = await readFile(cachePath, 'utf8');
    assert.equal(cacheText.includes('Couch/Sofa/Bed/Office'), false);
    const cacheKeys = Object.keys(JSON.parse(cacheText));
    assert.ok(cacheKeys.every((key) => /^[a-f0-9]{64}$/.test(key)));
    assert.equal((await stat(cachePath)).mode & 0o777, 0o600);

    let secondCalls = 0;
    const second = await polishRowsWithDeepSeek(sampleRows(), {
      apiKey: 'test-key',
      cachePath,
      fetchImpl: async () => {
        secondCalls += 1;
        throw new Error('cache should prevent API calls');
      },
    });

    assert.equal(secondCalls, 0);
    assert.equal(second.applied, 2);
    assert.equal(second.cached, 2);
    assert.equal(second.attempted, 0);
    assert.equal(second.rows[0].short_description, 'Bedsure Checkered Fleece Throw Blanket, Sage Green');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('polishRowsWithDeepSeek falls back to heuristic descriptions when the API fails', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'deepseek-test-'));
  const cachePath = path.join(dir, 'cache.json');

  try {
    const result = await polishRowsWithDeepSeek(sampleRows(), {
      apiKey: 'test-key',
      cachePath,
      fetchImpl: async () =>
        jsonResponse({ error: { message: 'Insufficient Balance' } }, 402),
    });

    assert.equal(result.applied, 0);
    assert.equal(result.attempted, 2);
    assert.match(result.error, /Insufficient Balance/);
    assert.equal(result.rows[0].short_description, 'Bedsure Checkered Fleece Throw Christmas Blanket Gift');
    assert.equal(result.rows[0].description_source, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('polishRowsWithDeepSeek without a key is a no-op with an error note', async () => {
  const rows = sampleRows();
  const result = await polishRowsWithDeepSeek(rows, {
    apiKey: '',
    fetchImpl: async () => {
      throw new Error('should not be called');
    },
  });

  assert.equal(result.applied, 0);
  assert.match(result.error, /No DeepSeek API key/);
  assert.deepEqual(result.rows, rows);
});

test('deepseekJson parses fenced JSON and reports missing content', async () => {
  const fenced = await deepseekJson({
    apiKey: 'test-key',
    user: 'return json',
    fetchImpl: async () =>
      jsonResponse({
        choices: [{ message: { content: '```json\n{"items":[{"id":"i0","description":"Rug"}]}\n```' } }],
      }),
  });
  assert.deepEqual(fenced, { items: [{ id: 'i0', description: 'Rug' }] });

  await assert.rejects(
    deepseekJson({
      apiKey: 'test-key',
      user: 'return json',
      fetchImpl: async () =>
        jsonResponse({ choices: [{ finish_reason: 'length', message: { content: '' } }] }),
    }),
    /returned no content \(finish_reason: length\)/,
  );
});
