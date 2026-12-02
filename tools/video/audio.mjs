// Narration and music for the demo video, generated once with ElevenLabs and kept in
// tools/video/audio/. Existing files are reused, so re-running only fills gaps.
//
//   node tools/video/audio.mjs voice     one mp3 per line in script.mjs
//   node tools/video/audio.mjs music <seconds>
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { eleven } from './eleven.mjs';
import { LINES, MUSIC_PROMPT, VOICE } from './script.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const dir = join(root, 'tools/video/audio');
mkdirSync(dir, { recursive: true });
const seconds = (file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString().trim());

const what = process.argv[2];
if (what === 'voice') {
  for (const line of LINES) {
    const file = join(dir, `vo-${line.id}.mp3`);
    if (!existsSync(file)) {
      const audio = await eleven(`/v1/text-to-speech/${VOICE.id}?output_format=mp3_44100_128`, {
        method: 'POST',
        accept: 'audio/mpeg',
        body: {
          text: line.text,
          model_id: 'eleven_multilingual_v2',
          voice_settings: { stability: 0.45, similarity_boost: 0.8, style: 0.35, use_speaker_boost: true },
        },
      });
      writeFileSync(file, audio);
    }
    console.log(`${line.id.padEnd(9)} ${seconds(file).toFixed(2)} s`);
  }
} else if (what === 'music') {
  const file = join(dir, 'music.mp3');
  if (!existsSync(file)) {
    const ms = Math.round(Number(process.argv[3] ?? 95) * 1000);
    const audio = await eleven('/v1/music?output_format=mp3_44100_128', {
      method: 'POST',
      accept: 'audio/mpeg',
      body: { prompt: MUSIC_PROMPT, music_length_ms: ms, force_instrumental: true },
    });
    writeFileSync(file, audio);
  }
  console.log(`music ${seconds(file).toFixed(2)} s`);
} else if (what === 'loop') {
  // Free plans have no music API: a seamless sound-effect loop in the same style stands in.
  const file = join(dir, 'music-loop.mp3');
  if (!existsSync(file)) {
    const audio = await eleven('/v1/sound-generation?output_format=mp3_44100_128', {
      method: 'POST',
      accept: 'audio/mpeg',
      body: {
        text: 'Seamless loop of bright, bouncy, playful instrumental game music: ukulele strumming, marimba melody, glockenspiel, light drums and handclaps, cheerful, 118 BPM, no vocals.',
        duration_seconds: 20,
        prompt_influence: 0.6,
        loop: true,
        model_id: 'eleven_text_to_sound_v2',
      },
    });
    writeFileSync(file, audio);
  }
  console.log(`loop ${seconds(file).toFixed(2)} s`);
} else {
  console.log('usage: node tools/video/audio.mjs voice | music <seconds>');
}
