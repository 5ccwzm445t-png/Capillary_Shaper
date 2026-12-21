// Capillary Shaper – allowed-range search for error messages, off the page's main thread
import { errorRanges } from "./model.js";
self.onmessage = (ev) => {
  const { id, P, ctx, errors } = ev.data;
  const out = [];
  for (const e of errors) {
    let r = [];
    try { r = errorRanges(P, ctx, e); } catch (x) { r = []; }
    out.push([e.cacheKey, r]);
  }
  self.postMessage({ id, out });
};
