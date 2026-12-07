import test from 'node:test';
import assert from 'node:assert/strict';
import { visionEndpoint, visionItems, visionRequest } from '../../src/lib/visionapi.js';

test('vision requests accept a local base or a full Chat Completions address', () => {
  const config = { visionBase: 'http://localhost:11434/v1/', visionModel: 'vision', visionKey: '' };
  const request = visionRequest(config, 'YWJj', 'Describe the picture');
  assert.equal(request.url, 'http://localhost:11434/v1/chat/completions');
  assert.equal(request.headers.authorization, undefined);
  assert.equal(request.body.model, 'vision');
  assert.deepEqual(request.body.messages[1].content[1], { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,YWJj' } });
  const keyed = visionRequest({ ...config, visionBase: 'https://example.test/api/chat/completions', visionKey: 'example' }, 'YWJj', 'Describe the picture');
  assert.equal(keyed.url, 'https://example.test/api/chat/completions');
  assert.equal(keyed.headers.authorization, 'Bearer example');
});

test('invalid API addresses and incomplete configuration are rejected', () => {
  for (const address of ['', 'file:///tmp/api', 'https://user:key@example.test', 'https://example.test/v1?key=x']) {
    assert.equal(visionEndpoint(address), null);
  }
  assert.throws(() => visionRequest({ visionBase: 'http://localhost:1234/v1' }, '', ''));
});

test('description responses can use a JSON fence and must contain an items array', () => {
  const response = { items: [{ n: 1, desc: 'A red chair', tags: ['chair'] }] };
  assert.deepEqual(visionItems('```json\n' + JSON.stringify(response) + '\n```'), response.items);
  assert.deepEqual(visionItems('{"items":{}}'), []);
  assert.deepEqual(visionItems('no JSON'), []);
});
