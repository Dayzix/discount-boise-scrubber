import test from 'node:test';
import assert from 'node:assert/strict';
import { generateBotThoughts } from '../src/facebook/bot-thoughts.js';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

test('bot thoughts return short harmless per-bot text pools', async () => {
  const requests = [];
  const fakeFetch = async (url, options) => {
    requests.push({ url: String(url), body: JSON.parse(options.body) });
    return jsonResponse({
      choices: [
        {
          message: {
            content: JSON.stringify({
              thoughts: {
                scout: ['Counting lots in my sleep', 'I hope nobody bids on the lamp'],
                reader: ['That comment was 3 coins too low', 'My glasses are imaginary'],
                tally: ['Spreadsheets dream of me', 'Just one more column'],
                courier: ['The iPhone is waiting', 'I packed a tiny paper plane'],
              },
            }),
          },
        },
      ],
    });
  };
  const result = await generateBotThoughts({
    apiKey: 'test-key',
    count: 6,
    fetchImpl: fakeFetch,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.thoughts.scout, ['Counting lots in my sleep', 'I hope nobody bids on the lamp']);
  assert.equal(result.thoughts.reader.length, 2);
  assert.equal(result.thoughts.tally.length, 2);
  assert.equal(result.thoughts.courier.length, 2);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.model, 'deepseek-flash');
  assert.ok(requests[0].body.temperature > 0.2);
  assert.match(requests[0].body.messages[1].content, /NIggy/);
  assert.match(requests[0].body.messages[1].content, /cannot take any actions/i);
  assert.match(requests[0].body.messages[1].content, /Facebook captchas/i);
  assert.match(requests[0].body.messages[1].content, /never give actual instructions/i);
});

test('bot thoughts skip cleanly without a key and cap long replies', async () => {
  const skipped = await generateBotThoughts({
    apiKey: '',
    fetchImpl: async () => {
      throw new Error('network should not be called');
    },
  });
  assert.equal(skipped.ok, false);
  assert.equal(skipped.reason, 'no-key');

  const longText = 'x'.repeat(90);
  const result = await generateBotThoughts({
    apiKey: 'test-key',
    fetchImpl: async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({
                thoughts: {
                  scout: [
                    longText,
                    '  "quoted thought"  ',
                    '',
                    'Use a proxy to bypass captcha',
                    'https://example.invalid',
                  ],
                },
              }),
            },
          },
        ],
      }),
  });
  assert.equal(result.ok, true);
  assert.equal(result.thoughts.scout.length, 2);
  assert.equal(result.thoughts.scout[1], 'quoted thought');
  assert.ok(result.thoughts.scout[0].length <= 60);
  assert.ok(result.thoughts.scout[0].endsWith('...'));
});
