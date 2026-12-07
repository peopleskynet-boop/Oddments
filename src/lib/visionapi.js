// OpenAI-compatible Chat Completions, with one thumbnail per request for local vision models.
export function visionEndpoint(base) {
  try {
    const url = new URL(String(base || '').trim());
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return null;
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = path.endsWith('/chat/completions') ? path : path + '/chat/completions';
    return url;
  } catch {
    return null;
  }
}

export function visionRequest(config, picture, prompt) {
  const url = visionEndpoint(config.visionBase);
  const model = String(config.visionModel || '').trim();
  if (!url || !model) throw new Error('Укажите адрес API и модель для описаний');
  const headers = { 'content-type': 'application/json' };
  if (config.visionKey) headers.authorization = 'Bearer ' + config.visionKey;
  const body = { model, messages: [
    { role: 'system', content: prompt },
    { role: 'user', content: [
      { type: 'text', text: 'Image 1' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + picture } },
    ] },
  ] };
  return { url: url.href, headers, body };
}

export function visionItems(text) {
  const json = String(text || '').match(/\{[\s\S]*\}/)?.[0];
  try {
    const items = JSON.parse(json || '{}').items;
    return Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
  } catch {
    return [];
  }
}
