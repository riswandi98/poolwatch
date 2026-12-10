# 👁️ Poolwatch — autonomous Solana market agent

**Poolwatch watches Solana pools so you don't have to.** Every 30 minutes, on its own, it scans CoinGecko's Solana onchain data, scores which pools are behaving abnormally, investigates the top movers, and publishes a short briefing for each: *what moved, why it flagged, the evidence, and the risk flags* — with every number sourced and timestamped.

It never trades, never touches a wallet, and never invents a number. When nothing is anomalous, it stays quiet instead of manufacturing news.

![Poolwatch briefings](docs/screenshots/briefings.png)

## Who it's for

Solana traders and community mods who can't stare at trending pages all day. Instead of a raw leaderboard of pumps, you get five investigated briefings per run that already answer the next questions: How old is this pool? How much liquidity is really there? Who holds the supply? Are people buying or rushing for the exit? Can the creator still print or freeze? Those checks are exactly where Solana rug pulls hide.

## How it works

One autonomous run (`lib/agent.mjs`):

1. **Scan** — pulls trending pools and new pools for the Solana network from CoinGecko.
2. **Score** — transparent anomaly scoring: 1h/24h price velocity, 24h volume vs. pool liquidity (turnover), brand-new pools with outsized volume, and buy/sell imbalance. Every scoring component is printed in the briefing as evidence.
3. **Investigate** — for the top 5 anomalies: token data, all pools (liquidity summed across the top 5), holder concentration, sell pressure across the most recent trades, and mint/freeze authority read **directly from the Solana blockchain**.
4. **Publish** — a grounded briefing per token: headline, evidence list, 🔴/🟠/🔵 risk flags, and a plain verdict. Briefings are assembled from data templates — there is no LLM in the loop that could hallucinate a figure.
5. **Log** — every step is timestamped in a public run log, so autonomy is auditable, not claimed.

You can also **ask the agent about any token**: paste a Solana mint address in the demo (or call the API) and it runs a fresh investigation on the spot.

![Ask Poolwatch about a token](docs/screenshots/investigate-bonk.png)

## How CoinGecko API is used

CoinGecko's onchain API is the agent's eyes. Endpoints used (network `solana`):

| Endpoint | What the agent does with it |
|---|---|
| `GET /onchain/networks/solana/trending_pools` | Finds pools the market is piling into |
| `GET /onchain/networks/solana/new_pools` | Catches brand-new pools before they trend |
| `GET /onchain/networks/solana/tokens/{address}` | Price, FDV, 24h volume |
| `GET /onchain/networks/solana/tokens/{address}/info` | Name, image, website, X handle |
| `GET /onchain/networks/solana/tokens/{address}/pools` | Liquidity per pool, pool age, DEX, price change, tx counts |
| `GET /onchain/networks/solana/tokens/{address}/top_holders` | Holder concentration (top 1 / top 10 %) |
| `GET /onchain/networks/solana/pools/{pool}/trades` | Buy vs. sell pressure from recent trade flow |

Data-quality details handled in code: liquidity is summed from per-pool reserves (the token-level total is unreliable for some tokens), and all-zero holder lists are treated as *unknown*, never as "widely held". CoinGecko attribution is shown in the demo footer wherever data is displayed.

## How Solana is used

- **Solana JSON-RPC `getAccountInfo`** reads each investigated token's mint account directly from mainnet to verify mint authority and freeze authority — the two powers behind most "can buy, can't sell" scams. This is ground truth from the chain, not an indexer.
- All market data is Solana-native: Solana pools, Solana DEXes (PumpSwap, Raydium, Orca…), Solana mint addresses throughout.
- Every briefing links the token and its main pool on Solscan so a reader can verify onchain in one click.

## Autonomous vs. human-approved

**The agent does on its own:** scheduled scans every 30 minutes (GitHub Actions cron, `.github/workflows/agent.yml`), anomaly scoring, investigations, briefing publication, and committing its output to `data/briefings.json` — the commit history is the public proof it runs unattended. On-demand runs and token investigations from the demo page.

**Needs a human:** anything involving money. Poolwatch is read-only by design — it holds no keys, signs nothing, and places no trades. Acting on a briefing is always the reader's decision. Changing scoring thresholds or the schedule is a code change a human reviews.

## Run it yourself

Requirements: Node.js 18+. No dependencies to install.

```bash
git clone https://github.com/riswandi98/poolwatch
cd poolwatch
cp .env.example .env        # add your CoinGecko API key (Analyst plan+)
export $(cat .env | xargs)

npm run dev                 # demo at http://localhost:3000
npm run agent               # one autonomous run → data/briefings.json
```

### API

```bash
# Latest autonomous run: briefings + run log (?fresh=1 forces a new scan)
curl http://localhost:3000/api/briefings

# Ask about any Solana token (example: BONK)
curl "http://localhost:3000/api/investigate?address=DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"
```

### Deploy

The demo is a static page plus two Vercel serverless functions (`api/briefings.js`, `api/investigate.js`). Import the repo into Vercel and set one environment variable: `COINGECKO_API_KEY`. For the autonomous schedule, add the same key as a GitHub Actions repository secret named `COINGECKO_API_KEY` — the workflow does the rest.

### Project layout

```
lib/market.mjs    CoinGecko + Solana RPC data layer, token investigation
lib/agent.mjs     scan → score → investigate → publish, run log
agent/run.mjs     CLI runner for scheduled autonomous runs
api/              Vercel serverless endpoints (briefings, investigate)
index.html        demo page (briefings, run log, ask-a-token)
data/             agent output, committed by the schedule
.github/workflows/agent.yml   the 30-minute autonomous schedule
```

## Example briefing (real run, 10 Dec 2026)

> **HOLD flagged by trending scan: price moved -24.0% in 1h.**
> Evidence: +168.2% in 24h · 24h volume is 17.4x the pool's liquidity · pool is only 16.3 hours old but already traded $3.41M · liquidity $196.9k across top 3 pools · sell share 60.0% of last 300 trades · mint/freeze authority locked (Solana RPC).
> 🔴 Main pool is 16.3 hours old — most rug pulls happen in the first day.
> **Verdict: Caution — the move is real, but so are the flags.**

## Honest limitations

- Anomaly scoring is heuristic and tuned for memecoin-style pools; it will flag some legitimate launches and miss slow-moving manipulation.
- Holder data isn't available for every token yet; Poolwatch says "unknown" rather than guessing.
- Briefings describe structure and flow, not fundamentals or news. Not financial advice.

## License

MIT. Market data by [CoinGecko](https://www.coingecko.com).
