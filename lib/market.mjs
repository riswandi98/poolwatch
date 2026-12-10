// Poolwatch — market data layer.
// Every number the agent publishes comes from one of these two sources:
//   1. CoinGecko API (onchain endpoints, network "solana")
//   2. Solana JSON-RPC (public endpoint) — mint account read directly onchain
// No dependencies: Node 18+ global fetch only.

const CG_BASE = 'https://pro-api.coingecko.com/api/v3';
const SOLANA_RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';

function cgHeaders() {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) throw new Error('COINGECKO_API_KEY is not set. Copy .env.example to .env and add your key.');
  return { 'x-cg-pro-api-key': key, accept: 'application/json' };
}

export async function cg(path) {
  const res = await fetch(CG_BASE + path, { headers: cgHeaders() });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`CoinGecko API error ${res.status} for ${path}`);
  return res.json();
}

export const fmtUSD = (n) => {
  if (n == null || isNaN(n)) return 'unknown';
  const sign = n < 0 ? '-' : '';
  const a = Math.abs(n);
  if (a >= 1_000_000) return sign + '$' + (a / 1_000_000).toFixed(2) + 'M';
  if (a >= 1_000) return sign + '$' + (a / 1_000).toFixed(1) + 'k';
  return sign + '$' + a.toFixed(2);
};
export const fmtPct = (n) => (n == null || isNaN(n) ? 'unknown' : (n > 0 ? '+' : '') + Number(n).toFixed(1) + '%');
export const num = (v) => (v == null ? null : parseFloat(v));

export function poolAgeHours(iso) {
  if (!iso) return null;
  return Math.max(0, (Date.now() - new Date(iso).getTime()) / 3_600_000);
}
export function fmtAge(hours) {
  if (hours == null) return 'unknown age';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min old`;
  if (hours < 48) return `${hours.toFixed(1)} hours old`;
  return `${Math.floor(hours / 24)} days old`;
}

// Read the token's mint account straight from Solana: can the creator still
// print supply or freeze holders?
export async function solanaMintInfo(address) {
  const res = await fetch(SOLANA_RPC, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'getAccountInfo',
      params: [address, { encoding: 'jsonParsed' }],
    }),
  });
  if (!res.ok) throw new Error(`Solana RPC error ${res.status}`);
  const body = await res.json();
  const parsed = body?.result?.value?.data?.parsed;
  if (!parsed || parsed.type !== 'mint') return null;
  return parsed.info;
}

export const isSolanaAddress = (a) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(a || '');

// Deep-dive one token: pools, liquidity, holders, trade pressure, authorities.
// Returns raw facts only — interpretation lives in lib/agent.mjs.
export async function investigateToken(address) {
  const [tokenRes, infoRes, poolsRes, holdersRes, mintInfo] = await Promise.all([
    cg(`/onchain/networks/solana/tokens/${address}`),
    cg(`/onchain/networks/solana/tokens/${address}/info`),
    cg(`/onchain/networks/solana/tokens/${address}/pools`),
    cg(`/onchain/networks/solana/tokens/${address}/top_holders`),
    solanaMintInfo(address).catch(() => null),
  ]);
  if (!tokenRes?.data) {
    const err = new Error('Token not found on CoinGecko onchain data. Check the address — brand-new tokens can take a few minutes to appear.');
    err.status = 404;
    throw err;
  }
  const t = tokenRes.data.attributes;
  const info = infoRes?.data?.attributes || {};
  const rawPools = poolsRes?.data || [];
  const pools = rawPools.map((p) => ({
    address: p.attributes.address,
    name: p.attributes.name,
    dex: p.relationships?.dex?.data?.id || null,
    created_at: p.attributes.pool_created_at || null,
    reserve_usd: num(p.attributes.reserve_in_usd),
    volume_h24_usd: num(p.attributes.volume_usd?.h24),
    price_change_h1: num(p.attributes.price_change_percentage?.h1),
    price_change_h24: num(p.attributes.price_change_percentage?.h24),
    tx_h1: p.attributes.transactions?.h1 || null,
  }));
  const mainPool = pools[0] || null;
  // total_reserve_in_usd on the token endpoint is unreliable for some tokens;
  // sum the top pools' reserves instead.
  const totalLiquidity = pools.slice(0, 5).reduce((s, p) => s + (p.reserve_usd || 0), 0);

  const holders = holdersRes?.data?.attributes?.holders || [];
  const top10raw = holders.slice(0, 10).reduce((s, h) => s + (parseFloat(h.percentage) || 0), 0);
  const holderFacts = top10raw > 0
    ? { top1_pct: parseFloat(holders[0].percentage), top10_pct: top10raw, count: holders.length }
    : null; // all-zero holder lists are missing data, not wide ownership

  let sellSharePct = null, tradesSampled = 0;
  if (mainPool?.address) {
    const tradesRes = await cg(`/onchain/networks/solana/pools/${mainPool.address}/trades`).catch(() => null);
    const trades = tradesRes?.data || [];
    let buyVol = 0, sellVol = 0;
    for (const tr of trades) {
      const a = tr.attributes;
      const vol = parseFloat(a.volume_in_usd) || 0;
      if (a.to_token_address === address) buyVol += vol;
      else if (a.from_token_address === address) sellVol += vol;
    }
    tradesSampled = trades.length;
    if (buyVol + sellVol > 0) sellSharePct = (sellVol / (buyVol + sellVol)) * 100;
  }

  return {
    address,
    name: t.name || info.name || 'Unknown token',
    symbol: t.symbol || info.symbol || '',
    image: info.image_url || t.image_url || null,
    price_usd: num(t.price_usd),
    fdv_usd: num(t.fdv_usd),
    volume_h24_usd: num(t.volume_usd?.h24),
    websites: info.websites || [],
    twitter: info.twitter_handle || null,
    pools,
    main_pool: mainPool,
    total_liquidity_usd: totalLiquidity || null,
    holders: holderFacts,
    sell_share_pct: sellSharePct,
    trades_sampled: tradesSampled,
    mint_authority_open: mintInfo ? mintInfo.mintAuthority != null : null,
    freeze_authority_open: mintInfo ? mintInfo.freezeAuthority != null : null,
    investigated_at: new Date().toISOString(),
  };
}
