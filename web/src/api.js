// All data access goes through our own API (relative URLs). No credentials here.
export async function getJson(path) {
  return requestJson(path);
}

export async function requestJson(path, options = {}) {
  const res = await fetch(`/api${path}`, {
    ...options,
    credentials: 'same-origin',
    headers: options.body ? { 'Content-Type': 'application/json', ...options.headers } : options.headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // The status travels with the error so a caller can tell "you may not see
    // this" (403) apart from a real failure and hide the section instead of
    // showing an alarming red alert.
    const error = new Error(body.error || `Request failed (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return body;
}
