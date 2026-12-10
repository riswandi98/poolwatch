// Autonomous runner — this is how Poolwatch works on its own schedule.
//   COINGECKO_API_KEY=... node agent/run.mjs
// Writes data/briefings.json (latest run + history of run summaries).
// Scheduled in production by .github/workflows/agent.yml (every 30 min),
// which commits the updated data file — the commit history is the public
// proof that the agent runs by itself.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { runAgent } from '../lib/agent.mjs';

const OUT = new URL('../data/briefings.json', import.meta.url);

let history = [];
try { history = JSON.parse(readFileSync(OUT, 'utf8')).history || []; } catch {}

const result = await runAgent();
history = [result.run, ...history].slice(0, 100);

mkdirSync(new URL('../data/', import.meta.url), { recursive: true });
writeFileSync(OUT, JSON.stringify({ ...result, history }, null, 2));

for (const line of result.log) console.log(`[${line.at}] ${line.msg}`);
console.log(`\nWrote ${result.briefings.length} briefings to data/briefings.json`);
