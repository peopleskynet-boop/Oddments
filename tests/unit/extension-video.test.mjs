import test from 'node:test';
import assert from 'node:assert/strict';

const event = { addListener() {} };
let click;
let message;
const chrome = {
  contextMenus: { onClicked: { addListener: (listener) => { click = listener; } } },
  storage: { local: { get: async () => ({ token: 'test', lang: 'en' }) }, onChanged: event },
  runtime: { onInstalled: event, onStartup: event, onMessage: { addListener: (listener) => { message = listener; } }, sendMessage: async () => {} },
  tabs: { onUpdated: event, sendMessage: async () => {} },
  commands: { onCommand: event },
  scripting: { executeScript: async () => [{ result: { image: 'https://example.test/cover.png' } }] },
};
globalThis.chrome = chrome;
await import('../../integrations/browser/background.js');
await globalThis.oddLangReady;

const xPage = 'https://x.com/person/status/123';
const blobSource = 'blob:https://x.com/some-id';
const directSource = 'https://video.twimg.com/video.mp4';
const xCdn = 'https://video.twimg.com/amplify_video/123';
const master = `${xCdn}/pl/master.m3u8?tag=21`;
const menu = (page, srcUrl, menuItemId = 'video') => click(
  { menuItemId, pageUrl: page, ...(srcUrl === undefined ? {} : { srcUrl }) },
  { id: 42, url: page, title: 'Post' },
);

function observe(t, { pick = null, chromium = false, recording = false, stream, source = null, importStatus = 200 } = {}) {
  const steps = [];
  const files = [];
  t.mock.method(chrome.tabs, 'sendMessage', async (_id, msg) => {
    steps.push(msg);
    if (msg.t === 'pickArea') return pick;
    if (msg.t === 'xVideoSource') return source;
    return true;
  });
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(input);
    if (input === directSource) return new Response('video bytes', { headers: { 'content-type': 'video/mp4' } });
    if (stream && url.origin === 'https://video.twimg.com') {
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      return stream(input);
    }
    assert.equal(url.hostname, '127.0.0.1');
    if (url.pathname === '/ping') return Response.json({ app: 'perch' });
    assert.equal(url.pathname, '/import');
    files.push({ name: url.searchParams.get('name'), body: await options.body.text() });
    return new Response(null, { status: importStatus });
  });
  if (chromium) {
    chrome.offscreen = { hasDocument: async () => recording, createDocument: async () => {} };
    chrome.tabCapture = { getMediaStreamId: async () => { steps.push({ t: 'capture' }); return 'stream-id'; } };
    t.mock.method(chrome.runtime, 'sendMessage', async (msg) => {
      steps.push(msg);
      return msg.t === 'recState' ? { on: recording } : { ok: true };
    });
    t.after(() => { delete chrome.offscreen; delete chrome.tabCapture; });
  }
  return { steps, files };
}

test('X blob and Twitter missing source request the Gecko area picker without importing a shortcut', async (t) => {
  const { steps, files } = observe(t);
  const twitterPage = 'https://mobile.twitter.com/person/status/123';
  await menu(xPage, blobSource);
  await click({ menuItemId: 'video' }, { id: 42, url: twitterPage, title: 'Post' });
  assert.deepEqual(steps.map(({ t, page, stopExisting }) => [t, page, stopExisting]), [
    ['xVideoSource', undefined, undefined], ['recLocal', xPage, false], ['recLocal', twitterPage, false],
  ]);
  assert.deepEqual(files, []);
});

test('Chromium waits for area confirmation before requesting tab capture', async (t) => {
  let confirm;
  const pick = new Promise((resolve) => { confirm = resolve; });
  const { steps, files } = observe(t, { chromium: true, pick });
  const saving = menu(xPage, blobSource);
  await new Promise(setImmediate);
  assert.deepEqual(steps.map(({ t }) => t), ['xVideoSource', 'pickArea']);
  assert.equal(steps[1].video, true);
  confirm({ x: 10, y: 10, w: 360, h: 240 });
  await saving;
  assert.deepEqual(steps.map(({ t }) => t), ['xVideoSource', 'pickArea', 'capture', 'recStart', 'recUi']);
  assert.deepEqual(files, []);
});

test('cancelling the Chromium picker leaves nothing to save', async (t) => {
  const { steps, files } = observe(t, { chromium: true });
  await menu(xPage);
  assert.deepEqual(steps.map(({ t }) => t), ['pickArea']);
  assert.deepEqual(files, []);
});

test('Save video does not stop an active recording; Area video still toggles it', async (t) => {
  const { steps, files } = observe(t, { chromium: true, recording: true });
  await menu(xPage, blobSource);
  assert.deepEqual(steps.map(({ t }) => t), ['xVideoSource', 'recState', 'toast']);
  assert.equal(steps[2].kind, 'err');
  await menu(xPage, undefined, 'rec');
  assert.deepEqual(steps.map(({ t }) => t), ['xVideoSource', 'recState', 'toast', 'recState', 'recCtl']);
  assert.equal(steps[4].do, 'stop');
  assert.deepEqual(files, []);
});

test('direct X video saves as MP4 and another site retains its shortcut', async (t) => {
  const { steps, files } = observe(t);
  const otherPage = 'https://x.com.example.test/post';
  await menu(xPage, directSource);
  await menu(otherPage, `blob:${otherPage}/id`);
  assert.deepEqual(steps.map(({ t }) => t), ['toast', 'toast']);
  assert.deepEqual(files[0], { name: 'video.mp4', body: 'video bytes' });
  assert.equal(files[1].name, 'Post.url');
  assert.ok(files[1].body.includes(`URL=${otherPage}`));
});

const box = (type, ...body) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.reduce((n, b) => n + b.length, 0));
  head.write(type, 4);
  return Buffer.concat([head, ...body]);
};
const init = (kind) => box('moov', box('trak', box('tkhd', Buffer.alloc(16)), box('mdia',
  box('mdhd', Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 232])), box('hdlr', Buffer.from(kind)))),
box('mvex', box('trex', Buffer.alloc(8))));
const segment = (text) => Buffer.concat([box('moof', box('mfhd', Buffer.alloc(8))), box('mdat', Buffer.from(text))]);

function fixture(url, { missingAudio = false } = {}) {
  const ref = url.replace(`${xCdn}/`, '');
  if (url === master) return new Response(`
#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="low",URI="audio-low.m3u8"
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="high",URI="audio.m3u8"
#EXT-X-STREAM-INF:RESOLUTION=320x568,CODECS="mp4a.40.2,avc1.4D401E",AUDIO="low"
video-low.m3u8
#EXT-X-STREAM-INF:RESOLUTION=720x1280,CODECS="mp4a.40.2,avc1.64001F",AUDIO="high"
video.m3u8
`);
  const audio = ref.includes('audio') || ref.startsWith('aud/');
  const folder = audio ? 'aud' : 'vid';
  if (ref === 'pl/video.m3u8' || ref === 'pl/audio.m3u8') return new Response(`
#EXTM3U
#EXT-X-MAP:URI="../${folder}/init.mp4"
../${folder}/one.m4s
../${folder}/two.m4s
${missingAudio && audio ? '' : '#EXT-X-ENDLIST'}
`);
  if (ref === `${folder}/init.mp4`) return new Response(init(audio ? 'soun' : 'vide'));
  if (/^(vid|aud)\/(one|two)\.m4s$/.test(ref)) return new Response(segment(ref));
  throw new Error('Unexpected request: ' + ref);
}

test('one click saves a single MP4 with every segment of the matched video and audio tracks', async (t) => {
  const { steps, files } = observe(t, { stream: fixture });
  await new Promise((reply) => message({ t: 'saveXVideo', hls: master, page: xPage, title: 'Earthset' },
    { tab: { id: 42, url: xPage } }, reply));
  assert.deepEqual(steps.map(({ t, kind }) => [t, kind]), [['toast', 'busy'], ['toast', 'ok']]);
  assert.equal(files.length, 1);
  assert.equal(files[0].name, 'Earthset.mp4');
  for (const track of ['vid', 'aud']) for (const part of ['one', 'two']) assert.ok(files[0].body.includes(`${track}/${part}.m4s`));
});

test('an incomplete audio playlist opens the recording picker without importing a silent file', async (t) => {
  const { steps, files } = observe(t, { source: { hls: master, page: xPage }, stream: (url) => fixture(url, { missingAudio: true }) });
  await menu(xPage, blobSource);
  assert.deepEqual(steps.map(({ t }) => t), ['xVideoSource', 'toast', 'toast', 'recLocal']);
  assert.equal(steps[2].kind, 'err');
  assert.deepEqual(files, []);
});

test('an import failure reports the error without offering a recording', async (t) => {
  const { steps } = observe(t, { source: { hls: master, page: xPage }, stream: fixture, importStatus: 401 });
  await menu(xPage, blobSource);
  assert.deepEqual(steps.map(({ t, kind }) => [t, kind]), [['xVideoSource', undefined], ['toast', 'busy'], ['toast', 'err']]);
});
