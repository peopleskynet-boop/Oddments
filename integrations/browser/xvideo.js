import { muxAV } from './fmp4.js';

const masterPath = /^(\/(?:amplify_video|ext_tw_video)\/\d+)\/pl\/[\w-]+\.m3u8$/;
const maxBytes = 96 * 1024 * 1024;

function attribute(line, name) {
  return line.match(new RegExp(`(?:^|[:,])${name}="([^"]+)"`))?.[1];
}

function selectTracks(master) {
  const audio = new Map();
  let best = null;
  for (const [i, line] of master.entries()) {
    if (line.startsWith('#EXT-X-MEDIA:') && /(?:[:,])TYPE=AUDIO(?:,|$)/.test(line)) {
      audio.set(attribute(line, 'GROUP-ID'), attribute(line, 'URI'));
    }
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const size = line.match(/\bRESOLUTION=(\d+)x(\d+)/);
    const group = attribute(line, 'AUDIO');
    if (!size || !group || !/\bavc1\./.test(attribute(line, 'CODECS') || '')) continue;
    const pixels = Number(size[1]) * Number(size[2]);
    if (!best || pixels > best.pixels) best = { pixels, group, url: master[i + 1] };
  }
  if (!best?.url || !audio.get(best.group)) throw new Error('Missing X video or audio playlist');
  return [best.url, audio.get(best.group)];
}

function segments(lines) {
  // X's public VOD playlists have one init file and a separate file for each media segment.
  if (!lines.includes('#EXT-X-ENDLIST') || lines.some((line) => /^#EXT-X-(?:KEY:|BYTERANGE:|DISCONTINUITY$)/.test(line))) {
    throw new Error('Unsupported X media playlist');
  }
  const maps = lines.filter((line) => line.startsWith('#EXT-X-MAP:'));
  const init = maps.length === 1 && !maps[0].includes('BYTERANGE=') && attribute(maps[0], 'URI');
  const media = lines.filter((line) => line && !line.startsWith('#'));
  if (!init || !media.length || media.length > 600) throw new Error('Invalid X media playlist');
  return [init, ...media];
}

export async function xVideoMp4(hls, get = fetch) {
  const master = new URL(hls);
  const prefix = master.pathname.match(masterPath)?.[1];
  if (master.origin !== 'https://video.twimg.com' || master.username || master.password || !prefix) {
    throw new Error('Invalid X video URL');
  }
  const transfer = new AbortController();
  const signal = AbortSignal.any([transfer.signal, AbortSignal.timeout(45_000)]);
  let bytes = 0;
  async function load(url, folder, ext) {
    if (url.origin !== master.origin || url.username || url.password || !url.pathname.startsWith(`${prefix}/${folder}/`) || !url.pathname.endsWith(ext)) {
      throw new Error('Unexpected X media URL');
    }
    const response = await get(url.href, { credentials: 'omit', redirect: 'error', signal });
    if (!response.ok) throw new Error(`X media HTTP ${response.status}`);
    return response;
  }
  async function playlist(url) {
    const response = await load(url, 'pl', '.m3u8');
    const lines = (await response.text()).trim().split(/\r?\n/).map((line) => line.trim());
    if (lines[0] !== '#EXTM3U') throw new Error('Invalid X playlist');
    return lines;
  }
  async function track(ref, folder) {
    const url = new URL(ref, master);
    const refs = segments(await playlist(url));
    const chunks = new Array(refs.length);
    let next = 0;
    async function download() {
      while (next < refs.length) {
        const i = next++;
        const response = await load(new URL(refs[i], url), folder, i === 0 ? '.mp4' : '.m4s');
        if (bytes + Number(response.headers.get('content-length')) > maxBytes) throw new Error('X video too large');
        const data = new Uint8Array(await response.arrayBuffer());
        bytes += data.length;
        if (bytes > maxBytes) throw new Error('X video too large');
        if (!data.length) throw new Error('Empty X media segment');
        chunks[i] = data;
      }
    }
    await Promise.all([download(), download()]);
    return new Uint8Array(await new Blob(chunks).arrayBuffer());
  }
  try {
    const [video, audio] = selectTracks(await playlist(master));
    const [videoBytes, audioBytes] = await Promise.all([track(video, 'vid'), track(audio, 'aud')]);
    return muxAV(videoBytes, audioBytes);
  } finally { transfer.abort(); }
}
