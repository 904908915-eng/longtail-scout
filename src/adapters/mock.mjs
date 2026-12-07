// Mock data adapter — the default and only adapter used by the demo/tests.
// Implements the adapter interface the agent depends on:
//   getMeta()   -> dataset metadata
//   getTokens() -> array of token objects (see src/mockData.mjs for shape)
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
