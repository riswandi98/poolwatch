// GET /api/briefings — run one autonomous Poolwatch scan and return the
// published briefings + run log. Cached in-memory for 5 minutes so a busy
// demo page does not burn the CoinGecko quota; ?fresh=1 forces a new run.
import { runAgent } from '../lib/agent.mjs';

let cache = null;

export default async function handler(req, res) {
  try {
    const fresh = new URL(req.url, 'http://x').searchParams.get('fresh') === '1';
    if (!fresh && cache && Date.now() - cache.at < 5 * 60_000) {
      return res.status(200).json({ ...cache.data, cached: true });
    }
    const data = await runAgent();
    cache = { at: Date.now(), data };
    return res.status(200).json({ ...data, cached: false });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}
