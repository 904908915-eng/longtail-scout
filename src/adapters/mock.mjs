// Mock data adapter — the default adapter used by the demo/tests.
// Implements the adapter interface the agent depends on:
//   getMeta()   -> dataset metadata
//   getTokens() -> array of token objects (see src/mockData.mjs for shape)
//
// DatasetAdapter wraps an already-fetched dataset (e.g. a live CoinGecko
// snapshot) behind the same synchronous interface, so the agent loop
// stays synchronous and deterministic given its input.
export class DatasetAdapter {
  constructor(dataset, name = "static") {
    this.dataset = dataset;
    this.name = name;
  }

  getMeta() {
    return this.dataset.meta;
  }

  getTokens() {
    return this.dataset.tokens;
  }

  getToken(id) {
    return this.dataset.tokens.find((t) => t.id === id) ?? null;
  }
}

export class MockAdapter {
  constructor(dataset) {
    this.dataset = dataset;
    this.name = "mock";
  }

  getMeta() {
    return this.dataset.meta;
  }

  getTokens() {
    return this.dataset.tokens;
  }

  getToken(id) {
    return this.dataset.tokens.find((t) => t.id === id) ?? null;
  }
}
