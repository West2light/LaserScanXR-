// Shared GLB ArrayBuffer cache (story + free viewer). Pure fetch, no three.js.
import { ASSETS, type Tier } from '../config';

type Listener = (got: number, total: number) => void;
interface Entry { promise: Promise<ArrayBuffer>; got: number; total: number; listeners: Set<Listener>; buf?: ArrayBuffer }
const store = new Map<Tier, Entry>();

export function isCached(tier: Tier) { return !!store.get(tier)?.buf; }
export function requestedTiers() { return [...store.keys()]; }

export function fetchGlb(tier: Tier, onProgress?: Listener): Promise<ArrayBuffer> {
  let e = store.get(tier);
  if (!e) {
    const info = ASSETS[tier];
    const entry: Entry = { promise: null as unknown as Promise<ArrayBuffer>, got: 0, total: info.bytes, listeners: new Set() };
    entry.promise = (async () => {
      const res = await fetch(info.url);
      if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
      entry.total = Number(res.headers.get('content-length')) || info.bytes;
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); entry.got += value.length;
        entry.listeners.forEach((l) => l(entry.got, Math.max(entry.total, entry.got)));
      }
      const buf = new Uint8Array(entry.got);
      let o = 0;
      for (const c of chunks) { buf.set(c, o); o += c.length; }
      entry.buf = buf.buffer;
      return buf.buffer;
    })();
    entry.promise.catch(() => { if (store.get(tier) === entry) store.delete(tier); }); // allow retry
    store.set(tier, entry);
    e = entry;
  }
  if (onProgress) {
    e.listeners.add(onProgress);
    if (e.got) onProgress(e.got, Math.max(e.total, e.got));
    e.promise.finally(() => e!.listeners.delete(onProgress)).catch(() => {});
  }
  return e.promise;
}
