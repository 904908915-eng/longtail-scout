// Solana read-only adapter (mock implementation + documented live path).
//
// Live mode would POST JSON-RPC 2.0 requests to SOLANA_RPC_URL using
// buildRpcRequest() below. Read-only methods planned:
//   getTokenSupply(mint)          -> verify reported total supply on-chain
//   getAccountInfo(mint)          -> mint account metadata (decimals, authority)
//   getTokenLargestAccounts(mint) -> holder concentration (top-20 share)
// No signing, no transactions, no wallet — read-only verification only.
//
// The mock adapter derives deterministic responses from the token object
// so the agent's deep-dive step can be demonstrated offline.

export function buildRpcRequest(method, params = [], id = 1) {
  return { jsonrpc: "2.0", id, method, params };
}

export class SolanaMockAdapter {
  constructor() {
    this.name = "solana-mock";
  }

  getTokenSupply(token) {
    return {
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
    return { context: { slot: 0, apiVersion: "mock" }, value: accounts, top10Share: Number(topShare.toFixed(4)) };
  }
}

export class SolanaLiveAdapter {
  constructor({ rpcUrl = process.env.SOLANA_RPC_URL } = {}) {
    this.name = "solana-live";
    this.rpcUrl = rpcUrl;
  }

  async rpc(method, params) {
    if (!this.rpcUrl) {
      throw new Error("SOLANA_RPC_URL is not set — live Solana adapter is disabled in the mock prototype.");
    }
    const res = await fetch(this.rpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(buildRpcRequest(method, params)),
    });
    if (!res.ok) throw new Error(`Solana RPC failed: ${res.status}`);
    const json = await res.json();
    if (json.error) throw new Error(`Solana RPC error: ${json.error.message}`);
    return json.result;
  }

  getTokenSupply(mint) {
    return this.rpc("getTokenSupply", [mint]);
  }

  getAccountInfo(mint) {
    return this.rpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]);
  }

  getTokenLargestAccounts(mint) {
    return this.rpc("getTokenLargestAccounts", [mint]);
  }
}
