import { useEffect, useMemo, useState } from "react";

// Owned by a single open Details page, including its tab and game switches.
// Keep in-flight lookups separate so eviction can't duplicate a pending call.
export class DetailCache<T> {
  private values = new Map<string, { value: T; until: number }>();
  private pending = new Map<string, Promise<T>>();

  constructor(private limit: number, private lifetimeMs: number,
    private cacheable: (value: T) => boolean = () => true) {}

  get inFlight() { return this.pending.size; }

  isPending(key: string) { return this.pending.has(key); }

  peek(key: string) {
    const entry = this.values.get(key);
    return entry && entry.until > Date.now() ? entry.value : undefined;
  }

  load(key: string, request: () => Promise<T>): Promise<T> {
    const hit = this.peek(key);
    if (hit !== undefined) return Promise.resolve(hit);
    const existing = this.pending.get(key);
    if (existing) return existing;
    const promise = request().then(value => {
      if (value === undefined || !this.cacheable(value)) return value;
      this.values.delete(key);
      this.values.set(key, { value, until: Date.now() + this.lifetimeMs });
      if (this.values.size > this.limit) this.values.delete(this.values.keys().next().value!);
      return value;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, promise);
    return promise;
  }
}

// undefined while pending, null on failure. A cache hit is visible on the
// first render and a late response only warms its own key.
export function useDetailData<T>(cache: DetailCache<T>, key: string | null,
  request: () => Promise<T>, delay = 0) {
  const lookup = useMemo(() => ({ key, cached: key ? cache.peek(key) : undefined }), [cache, key]);
  const [result, setResult] = useState<{ lookup: typeof lookup; value: T | null }>();
  useEffect(() => {
    if (!key || lookup.cached !== undefined || result?.lookup === lookup) return;
    let active = true;
    const finish = (value: T | null) => { if (active) setResult({ lookup, value }); };
    const start = () => void cache.load(key, request).then(finish, () => finish(null));
    const timer = delay && !cache.isPending(key) ? window.setTimeout(start, delay) : undefined;
    if (timer === undefined) start();
    return () => {
      active = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [cache, key, request, delay, lookup, result]);
  return result?.lookup === lookup ? result.value : lookup.cached;
}
