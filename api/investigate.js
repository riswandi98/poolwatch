// GET /api/investigate?address=<solana mint> — "ask the agent about a token":
// triggers a fresh investigation (CoinGecko deep-dive + Solana RPC) and
// returns one grounded briefing.
import { investigateToken, isSolanaAddress } from '../lib/market.mjs';
import { buildBriefing } from '../lib/agent.mjs';

export default async function handler(req, res) {
  const address = new URL(req.url, 'http://x').searchParams.get('address') || '';
  if (!isSolanaAddress(address)) {
    return res.status(400).json({ error: 'That does not look like a Solana token address (32–44 base58 characters).' });
  }
  try {
    const facts = await investigateToken(address);
    return res.status(200).json({ briefing: buildBriefing(facts) });
  } catch (e) {
    return res.status(e.status || 500).json({ error: e.message });
  }
}
