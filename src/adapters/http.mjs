// Shared HTTP client for live adapters: file cache + rate limiting + retries.
//
// - Cache: one JSON file per (method, URL, body) hash under `cacheDir`,
//   storing { fetchedAt, status, body }. Entries younger than `ttlMs`
//   (default 6h) are served from disk with no network call and no
//   rate-limit wait. `refresh: true` bypasses reads (still writes).
// - Rate limit: network requests are spaced at least `minIntervalMs`
//   apart (default 600ms), across all calls through this client.
// - Retries: HTTP 429, HTTP 5xx and network errors retry up to
//   `maxRetries` times (default 3) with exponential backoff
//   (baseDelayMs * 2^attempt, honouring a Retry-After header when the
//   response carries one, capped at 30s). Other 4xx fail immediately.
//
// `now` and `sleep` are injectable so tests can run offline and instantly.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

export const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000;
export const DEFAULT_MIN_INTERVAL_MS = 600;

export class HttpError extends Error {
  constructor(status, url, message) {
    super(message ?? `HTTP ${status} for ${url}`);
    this.name = "HttpError";
    this.status = status;
    this.url = url;
  }
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HttpClient {
  constructor({
    fetchImpl = globalThis.fetch,
    cacheDir = null,
    ttlMs = DEFAULT_TTL_MS,
    refresh = false,
    minIntervalMs = DEFAULT_MIN_INTERVAL_MS,
    maxRetries = 3,
    baseDelayMs = 1000,
    now = () => Date.now(),
    sleep = defaultSleep,
  } = {}) {
    if (typeof fetchImpl !== "function") throw new Error("HttpClient needs a fetch implementation");
    this.fetchImpl = fetchImpl;
    this.cacheDir = cacheDir;
    this.ttlMs = ttlMs;
    this.refresh = refresh;
    this.minIntervalMs = minIntervalMs;
    this.maxRetries = maxRetries;
    this.baseDelayMs = baseDelayMs;
    this.now = now;
    this.sleep = sleep;
    this.lastRequestAt = null;
    this.stats = { networkCalls: 0, cacheHits: 0, retries: 0 };
  }

  cacheKey(method, url, body) {
    return createHash("sha256").update(`${method}\n${url}\n${body ?? ""}`).digest("hex");
  }

  async readCache(key) {
    if (!this.cacheDir || this.refresh) return null;
    try {
      const raw = await readFile(join(this.cacheDir, `${key}.json`), "utf8");
      const entry = JSON.parse(raw);
      if (typeof entry.fetchedAt !== "number" || !("body" in entry)) return null;
      if (this.now() - entry.fetchedAt > this.ttlMs) return null;
      return entry.body;
    } catch {
      return null; // missing or corrupt cache entry -> treat as a miss
    }
  }

  async writeCache(key, body) {
    if (!this.cacheDir) return;
    try {
      await mkdir(this.cacheDir, { recursive: true });
      await writeFile(
        join(this.cacheDir, `${key}.json`),
        JSON.stringify({ fetchedAt: this.now(), status: 200, body }),
      );
    } catch {
      // Cache writes are best-effort; a failed write must not fail the run.
    }
  }

  async waitForSlot() {
    if (this.lastRequestAt == null || this.minIntervalMs <= 0) return;
    const wait = this.minIntervalMs - (this.now() - this.lastRequestAt);
    if (wait > 0) await this.sleep(wait);
  }

  retryDelayMs(attempt, res) {
    const retryAfter = res?.headers?.get?.("retry-after");
    const seconds = retryAfter ? Number(retryAfter) : NaN;
    if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 30_000);
    return this.baseDelayMs * 2 ** attempt;
  }

  async request(method, url, { headers = {}, body = null } = {}) {
    const key = this.cacheKey(method, url, body);
    const cached = await this.readCache(key);
    if (cached !== null) {
      this.stats.cacheHits += 1;
      return cached;
    }

    let lastError = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.waitForSlot();
      this.lastRequestAt = this.now();
      this.stats.networkCalls += 1;
      let res;
      try {
        res = await this.fetchImpl(url, { method, headers, body: body ?? undefined });
      } catch (err) {
        lastError = err;
        if (attempt < this.maxRetries) {
          this.stats.retries += 1;
          await this.sleep(this.retryDelayMs(attempt, null));
          continue;
        }
        throw new HttpError(0, url, `Network error for ${url}: ${err.message}`);
      }
      if (res.ok) {
        const json = await res.json();
        await this.writeCache(key, json);
        return json;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < this.maxRetries) {
        this.stats.retries += 1;
        await this.sleep(this.retryDelayMs(attempt, res));
        continue;
      }
      throw new HttpError(res.status, url);
    }
    throw lastError ?? new HttpError(0, url, `Request failed for ${url}`);
  }

  getJson(url, { headers = {} } = {}) {
    return this.request("GET", url, { headers: { accept: "application/json", ...headers } });
  }

  postJson(url, payload, { headers = {} } = {}) {
    return this.request("POST", url, {
      headers: { "content-type": "application/json", accept: "application/json", ...headers },
      body: JSON.stringify(payload),
    });
  }
}
