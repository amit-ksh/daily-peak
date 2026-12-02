// ElevenLabs helpers for the demo video. The key is read from ../store.txt (ELEVENLABS_API_KEY=...)
// or the environment, and is never printed or written anywhere.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));

export function apiKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY.trim();
  const line = readFileSync(join(root, '../store.txt'), 'utf8')
    .split(/\r?\n/)
    .find((l) => l.startsWith('ELEVENLABS_API_KEY='));
  if (!line) throw new Error('No ELEVENLABS_API_KEY line in store.txt');
  return line.slice('ELEVENLABS_API_KEY='.length).trim();
}

export async function eleven(path, { method = 'GET', body, accept = 'application/json' } = {}) {
  const res = await fetch(`https://api.elevenlabs.io${path}`, {
    method,
    headers: { 'xi-api-key': apiKey(), 'content-type': 'application/json', accept },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    const text = (await res.text()).slice(0, 400);
    throw new Error(`ElevenLabs ${method} ${path.split('?')[0]}: ${res.status} ${text}`);
  }
  return accept === 'application/json' ? res.json() : Buffer.from(await res.arrayBuffer());
}

if (process.argv[2] === 'check') {
  const sub = await eleven('/v1/user/subscription').catch(() => null);
  if (sub) console.log('plan', sub.tier, 'characters', sub.character_count, '/', sub.character_limit);
  const { voices } = await eleven('/v1/voices');
  console.log(voices.map((v) => `${v.name} [${v.voice_id}] ${v.labels?.gender ?? ''} ${v.labels?.age ?? ''} ${v.labels?.accent ?? ''} ${v.labels?.description ?? v.labels?.descriptive ?? ''} ${v.labels?.use_case ?? ''}`).join('\n'));
}
