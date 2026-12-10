// Poolwatch — the autonomous agent.
// One run = scan Solana pools on CoinGecko → score what looks anomalous →
// investigate the top movers (CoinGecko deep-dive + Solana RPC) → publish
// grounded briefings. Briefings are assembled from data templates only:
// the agent never invents a number, and every figure carries its source.

import { cg, investigateToken, fmtUSD, fmtPct, fmtAge, poolAgeHours, num } from './market.mjs';

const WSOL = 'So11111111111111111111111111111111111111112';
const STABLES = new Set([
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
]);

function poolCandidate(p, source) {
  const a = p.attributes;
  const baseId = p.relationships?.base_token?.data?.id || '';
  const address = baseId.replace(/^solana_/, '');
  return {
    source,
    address,
    pool_address: a.address,
    pool_name: a.name,
    dex: p.relationships?.dex?.data?.id || null,
    created_at: a.pool_created_at || null,
    reserve_usd: num(a.reserve_in_usd),
    volume_h24_usd: num(a.volume_usd?.h24),
    price_change: {
      m5: num(a.price_change_percentage?.m5),
      h1: num(a.price_change_percentage?.h1),
      h6: num(a.price_change_percentage?.h6),
      h24: num(a.price_change_percentage?.h24),
    },
    tx_h1: a.transactions?.h1 || null,
    fdv_usd: num(a.fdv_usd),
  };
}

// How "worth investigating" is this pool right now? Transparent scoring —
// every component is also shown in the briefing as evidence.
export function anomalyScore(c) {
  const reasons = [];
  let score = 0;
  const h1 = Math.abs(c.price_change.h1 || 0);
  const h24 = Math.abs(c.price_change.h24 || 0);
  if (h1 >= 20) { score += Math.min(40, h1); reasons.push(`price moved ${fmtPct(c.price_change.h1)} in 1h`); }
  if (h24 >= 100) { score += 25; reasons.push(`price moved ${fmtPct(c.price_change.h24)} in 24h`); }
  const turnover = c.reserve_usd > 0 && c.volume_h24_usd != null ? c.volume_h24_usd / c.reserve_usd : null;
  if (turnover != null && turnover >= 2) { score += Math.min(25, turnover * 4); reasons.push(`24h volume is ${turnover.toFixed(1)}x the pool's liquidity`); }
  const ageH = poolAgeHours(c.created_at);
  if (ageH != null && ageH < 24 && (c.volume_h24_usd || 0) >= 50_000) {
    score += 20; reasons.push(`pool is only ${fmtAge(ageH)} but already traded ${fmtUSD(c.volume_h24_usd)} in 24h`);
  }
  const tx = c.tx_h1;
  if (tx && tx.buys + tx.sells >= 200) {
    const buyShare = tx.buys / (tx.buys + tx.sells);
    if (buyShare >= 0.65 || buyShare <= 0.35) {
      score += 15;
      reasons.push(`${tx.buys} buys vs ${tx.sells} sells in the last hour`);
    }
  }
  return { score: Math.round(score), reasons, turnover };
}

function riskFlags(f) {
  const flags = [];
  const ageH = poolAgeHours(f.main_pool?.created_at);
  if (ageH != null && ageH < 24) flags.push({ level: 'high', text: `Main pool is ${fmtAge(ageH)} — most rug pulls happen in the first day.` });
  else if (ageH != null && ageH < 24 * 14) flags.push({ level: 'med', text: `Main pool is ${fmtAge(ageH)} — still a young market.` });
  if (f.total_liquidity_usd != null && f.total_liquidity_usd < 25_000)
    flags.push({ level: 'high', text: `Only ${fmtUSD(f.total_liquidity_usd)} of liquidity across top pools — exits can crash the price.` });
  else if (f.total_liquidity_usd != null && f.total_liquidity_usd < 100_000)
    flags.push({ level: 'med', text: `Thin liquidity: ${fmtUSD(f.total_liquidity_usd)} across top pools.` });
  if (f.mint_authority_open) flags.push({ level: 'high', text: 'Mint authority is still open (read from Solana RPC) — supply can be printed.' });
  if (f.freeze_authority_open) flags.push({ level: 'high', text: 'Freeze authority is still open (read from Solana RPC) — holder wallets can be frozen.' });
  if (f.holders && f.holders.top1_pct > 30)
    flags.push({ level: 'high', text: `Biggest wallet holds ${f.holders.top1_pct.toFixed(1)}% of supply (top 10: ${f.holders.top10_pct.toFixed(1)}%).` });
  else if (f.holders && f.holders.top10_pct > 65)
    flags.push({ level: 'med', text: `Top 10 wallets hold ${f.holders.top10_pct.toFixed(1)}% of supply.` });
  if (f.sell_share_pct != null && f.sell_share_pct > 65)
    flags.push({ level: 'med', text: `${f.sell_share_pct.toFixed(1)}% of recent trade money was sells (${f.trades_sampled} trades sampled).` });
  if (!f.holders) flags.push({ level: 'info', text: 'CoinGecko has no holder breakdown for this token yet — concentration unknown, not safe.' });
  if (f.mint_authority_open === null) flags.push({ level: 'info', text: 'Could not read mint account from Solana RPC this run — authority status unknown.' });
  return flags;
}

function verdictLine(f, flags) {
  const high = flags.filter((x) => x.level === 'high').length;
  const med = flags.filter((x) => x.level === 'med').length;
  if (high >= 2) return { level: 'high', text: 'High risk — multiple serious flags. Treat any position as money you can lose entirely.' };
  if (high === 1 || med >= 2) return { level: 'med', text: 'Caution — the move is real, but so are the flags below. Size accordingly.' };
  return { level: 'low', text: 'No major structural flags found in this pass. Price can still fall — this is data, not advice.' };
}

// Turn investigated facts + scan evidence into one published briefing.
export function buildBriefing(facts, candidate = null) {
  const flags = riskFlags(facts);
  const ageH = poolAgeHours(facts.main_pool?.created_at);
  const evidence = [];
  if (candidate) for (const r of candidate.reasons) evidence.push(r);
  evidence.push(`liquidity ${fmtUSD(facts.total_liquidity_usd)} across top ${Math.min(5, facts.pools.length)} pools`);
  if (facts.volume_h24_usd != null) evidence.push(`24h volume ${fmtUSD(facts.volume_h24_usd)}`);
  if (ageH != null) evidence.push(`main pool ${fmtAge(ageH)} on ${facts.main_pool?.dex || 'unknown DEX'}`);
  if (facts.holders) evidence.push(`top wallet ${facts.holders.top1_pct.toFixed(1)}%, top 10 ${facts.holders.top10_pct.toFixed(1)}%`);
  if (facts.sell_share_pct != null) evidence.push(`sell share ${facts.sell_share_pct.toFixed(1)}% of last ${facts.trades_sampled} trades`);
  evidence.push(`mint authority ${facts.mint_authority_open === null ? 'unknown' : facts.mint_authority_open ? 'OPEN' : 'locked'}, freeze authority ${facts.freeze_authority_open === null ? 'unknown' : facts.freeze_authority_open ? 'OPEN' : 'locked'} (Solana RPC)`);

  const move = candidate
    ? `${facts.symbol || facts.name} flagged by ${candidate.source} scan: ${candidate.reasons[0] || 'unusual activity'}.`
    : `${facts.symbol || facts.name} investigated on request.`;

  return {
    id: `${facts.address.slice(0, 8)}-${Date.now()}`,
    token: {
      name: facts.name, symbol: facts.symbol, address: facts.address,
      image: facts.image, price_usd: facts.price_usd, fdv_usd: facts.fdv_usd,
      volume_h24_usd: facts.volume_h24_usd, twitter: facts.twitter, websites: facts.websites,
    },
    headline: move,
    anomaly_score: candidate ? candidate.score : null,
    evidence,
    risk_flags: flags,
    verdict: verdictLine(facts, flags),
    main_pool: facts.main_pool ? { address: facts.main_pool.address, dex: facts.main_pool.dex, created_at: facts.main_pool.created_at } : null,
    published_at: new Date().toISOString(),
    sources: ['CoinGecko onchain API (Solana)', 'Solana JSON-RPC getAccountInfo'],
  };
}

// One autonomous run. Returns briefings + a run log proving what the agent
// did on its own, in order, with timestamps.
export async function runAgent({ maxInvestigations = 5 } = {}) {
  const startedAt = new Date();
  const log = [];
  const step = (msg) => log.push({ at: new Date().toISOString(), msg });

  step('Run started. Scanning Solana pools on CoinGecko (trending + new).');
  const [trending, fresh] = await Promise.all([
    cg('/onchain/networks/solana/trending_pools?page=1'),
    cg('/onchain/networks/solana/new_pools?page=1'),
  ]);
  const candidates = [];
  const seen = new Set();
  for (const [res, source] of [[trending, 'trending'], [fresh, 'new-pool']]) {
    for (const p of res?.data || []) {
      const c = poolCandidate(p, source);
      if (!c.address || c.address === WSOL || STABLES.has(c.address) || seen.has(c.address)) continue;
      seen.add(c.address);
      candidates.push(c);
    }
  }
  step(`Scanned ${candidates.length} unique token pools. Scoring anomalies (price velocity, volume/liquidity turnover, pool age, buy/sell imbalance).`);

  const scored = candidates
    .map((c) => ({ ...c, ...anomalyScore(c) }))
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score);
  step(`${scored.length} pools passed the anomaly threshold. Investigating top ${Math.min(maxInvestigations, scored.length)}.`);

  const briefings = [];
  for (const c of scored.slice(0, maxInvestigations)) {
    try {
      const facts = await investigateToken(c.address);
      briefings.push(buildBriefing(facts, c));
      step(`Investigated ${facts.symbol || facts.name} (${c.address.slice(0, 8)}…): anomaly score ${c.score}, briefing published.`);
    } catch (e) {
      step(`Skipped ${c.address.slice(0, 8)}…: ${e.message}`);
    }
  }
  step(`Run finished in ${((Date.now() - startedAt) / 1000).toFixed(1)}s. ${briefings.length} briefings published. No trades placed — Poolwatch is read-only by design.`);

  return {
    run: { started_at: startedAt.toISOString(), finished_at: new Date().toISOString(), pools_scanned: candidates.length, anomalies_found: scored.length, briefings_published: briefings.length },
    log,
    briefings,
  };
}
