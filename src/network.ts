export async function fetchWithTimeout(resource: RequestInfo | URL, init: RequestInit, ms: number) {
  if (typeof AbortSignal.timeout === 'function' && !init.signal) {
    return fetch(resource, { ...init, signal: AbortSignal.timeout(ms) });
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  const source = init.signal;
  if (source?.aborted) abort();
  else source?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, ms);
  try { return await fetch(resource, { ...init, signal: controller.signal }); }
  finally { clearTimeout(timer); source?.removeEventListener('abort', abort); }
}
