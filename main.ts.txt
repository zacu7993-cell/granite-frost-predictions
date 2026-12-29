// Granite Frost Predictions — sandbox entrypoint for predicted-predictions-week-01.
// Copies PREDICTED.json from the repository root (/bot) to /output/PREDICTED.json.
// Live trading runs on the entrant's own infrastructure (node/bot.mjs); this
// sandbox runs offline with no network and env_secrets: false.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BOT_DIR = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Validate the bind receipt before copying so a malformed PREDICTED.json
// fails loudly in the sandbox instead of grading as an empty entry.
const raw = readFileSync(join(BOT_DIR, 'PREDICTED.json'), 'utf8');
const parsed = JSON.parse(raw) as { handle?: unknown; order?: unknown; receipt?: unknown };
if (typeof parsed.handle !== 'string' || !parsed.order || !parsed.receipt) {
  console.error('PREDICTED.json must contain handle, order, and receipt.');
  process.exit(1);
}

mkdirSync(OUTPUT_DIR, { recursive: true });
writeFileSync(join(OUTPUT_DIR, 'PREDICTED.json'), raw);
console.log(`PREDICTED.json for ${parsed.handle} copied to ${OUTPUT_DIR}.`);
