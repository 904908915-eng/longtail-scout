// Solana read-only adapter: deterministic mock + live JSON-RPC.
//
// Live mode POSTs JSON-RPC 2.0 requests to the public mainnet endpoint
// (override with SOLANA_RPC_URL). Read-only methods only:
//   getTokenSupply(mint)          -> verify reported total supply on-chain
//   getAccountInfo(mint)          -> mint account metadata (decimals,
//                                    mint/freeze authority, supply)
//   getTokenLargestAccounts(mint) -> holder concentration (top-10 share)
// No signing, no transactions, no wallet — read-only verification only.
//
// Live failures degrade instead of throwing: every live method resolves
// to { available: false, reason } when the RPC is unreachable, returns
// an error, or the token has no mint address, so a flaky RPC can never
// abort the whole research run. Requests go through the shared
// HttpClient (cache + rate limit + backoff). In proxied environments
// Node's fetch needs NODE_USE_ENV_PROXY=1 to honour the proxy env vars.
import { HttpClient } from "./http.mjs";

export const DEFAULT_SOLANA_RPC_URL = "https://api.mainnet-beta.solana.com";

export function buildRpcRequest(method, params = [], id = 1) {
  return { jsonrpc: "2.0", id, method, params };
}

function resolveMint(tokenOrMint) {
  if (!tokenOrMint) return null;
  return typeof tokenOrMint === "string" ? tokenOrMint : tokenOrMint.mint ?? null;
}

export class SolanaMockAdapter {
  constructor() {
    this.name = "solana-mock";
  }

  getTokenSupply(token) {
    return {
      available: true,
      context: { slot: 0, apiVersion: "mock" },
      value: {
        amount: String(Math.round((token.totalSupply ?? 0) * 1e6)),
        decimals: 6,
        uiAmount: token.totalSupply ?? 0,
        uiAmountString: String(token.totalSupply ?? 0),
      },
    };
  }

  getAccountInfo(token) {
    return {
      available: true,
      context: { slot: 0, apiVersion: "mock" },
      value: {
        data: {
          parsed: {
            info: {
              decimals: 6,
              freezeAuthority: null,
              isInitialized: true,
              mintAuthority: null,
              supply: String(Math.round((token.totalSupply ?? 0) * 1e6)),
            },
            type: "mint",
          },
          program: "spl-token",
        },
        executable: false,
        lamports: 1461600,
        owner: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      },
      decimals: 6,
      mintAuthority: null,
      freezeAuthority: null,
    };
  }

  // Deterministic pseudo-concentration: fewer holders => top accounts
  // hold a larger share. Returns the mock top-10 share (0..1).
  getTokenLargestAccounts(token) {
    const holders = Math.max(token.holders ?? 100, 1);
    const topShare = Math.min(0.95, 12 / Math.sqrt(holders) / 10 + 0.08);
    const accounts = [];
    let remaining = topShare;
    for (let i = 0; i < 10; i++) {
      const share = i === 9 ? remaining : remaining * 0.32;
      remaining -= share;
      accounts.push({
        address: `DEMOwallet${String(i).padStart(2, "0")}${token.symbol}`,
        amount: String(Math.round((token.totalSupply ?? 0) * share * 1e6)),
        uiAmount: Number(((token.totalSupply ?? 0) * share).toFixed(2)),
        share: Number(share.toFixed(4)),
      });
    }
    return { available: true, context: { slot: 0, apiVersion: "mock" }, value: accounts, top10Share: Number(topShare.toFixed(4)) };
  }
}

export class SolanaLiveAdapter {
  constructor({
    rpcUrl = process.env.SOLANA_RPC_URL ?? DEFAULT_SOLANA_RPC_URL,
    fetchImpl = globalThis.fetch,
    cacheDir = null,
    refresh = false,
    now = () => Date.now(),
    sleep = undefined,
    minIntervalMs = undefined,
  } = {}) {
    this.name = "solana-rpc";
    this.rpcUrl = rpcUrl;
    this.client = new HttpClient({
      fetchImpl,
      cacheDir,
      refresh,
      now,
      ...(sleep ? { sleep } : {}),
      ...(minIntervalMs != null ? { minIntervalMs } : {}),
    });
  }

  // Never throws: resolves to { available: false, reason } on any
  // transport or RPC-level failure.
  async rpc(method, params) {
    try {
      const json = await this.client.postJson(this.rpcUrl, buildRpcRequest(method, params));
      if (json?.error) {
        return { available: false, method, reason: `RPC error: ${json.error.message ?? JSON.stringify(json.error)}` };
      }
      if (!json || !("result" in json)) {
        return { available: false, method, reason: "Malformed RPC response (no result field)" };
      }
      return { available: true, result: json.result };
    } catch (err) {
      return { available: false, method, reason: err.message };
    }
  }

  async getTokenSupply(tokenOrMint) {
    const mint = resolveMint(tokenOrMint);
    if (!mint) return { available: false, method: "getTokenSupply", reason: "token has no mint address" };
    const r = await this.rpc("getTokenSupply", [mint]);
    if (!r.available) return r;
    return { available: true, context: r.result?.context ?? null, value: r.result?.value ?? null };
  }

  async getAccountInfo(tokenOrMint) {
    const mint = resolveMint(tokenOrMint);
    if (!mint) return { available: false, method: "getAccountInfo", reason: "token has no mint address" };
    const r = await this.rpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]);
    if (!r.available) return r;
    const info = r.result?.value?.data?.parsed?.info ?? null;
    if (!info) return { available: false, method: "getAccountInfo", reason: "mint account not found or not a parsed SPL mint" };
    return {
      available: true,
      context: r.result?.context ?? null,
      value: r.result.value,
      decimals: info.decimals ?? null,
      supply: info.supply ?? null,
      mintAuthority: info.mintAuthority ?? null,
      freezeAuthority: info.freezeAuthority ?? null,
      isInitialized: info.isInitialized ?? null,
    };
  }

  // top10Share needs a supply denominator: pass the uiAmount from a
  // prior getTokenSupply call, or this fetches it (one extra RPC call).
  async getTokenLargestAccounts(tokenOrMint, supplyUiAmount = null) {
    const mint = resolveMint(tokenOrMint);
    if (!mint) return { available: false, method: "getTokenLargestAccounts", reason: "token has no mint address" };
    const r = await this.rpc("getTokenLargestAccounts", [mint]);
    if (!r.available) return r;
    const accounts = r.result?.value ?? [];
    let supply = supplyUiAmount;
    if (!(supply > 0)) {
      const s = await this.getTokenSupply(mint);
      supply = s.available ? s.value?.uiAmount : null;
    }
    const top10 = accounts.slice(0, 10).reduce((acc, a) => acc + (a.uiAmount ?? 0), 0);
    return {
      available: true,
      context: r.result?.context ?? null,
      value: accounts,
      top10Share: supply > 0 ? Number((top10 / supply).toFixed(4)) : null,
    };
  }
}
