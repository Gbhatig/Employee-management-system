let currentRole = 'SUPER_ADMIN';
let currentUserId = 'super_admin';

export function setAuthContext(role, userId) {
  currentRole = role;
  currentUserId = userId || role.toLowerCase();
}

export function getAuthContext() {
  return { role: currentRole, userId: currentUserId };
}

export async function apiFetch(url, options = {}) {
  const headers = {
    'X-User-Role': currentRole,
    'X-User-Id': currentUserId,
    ...(options.headers || {})
  };
  if (options.body && !(options.body instanceof FormData) && typeof options.body === 'object') {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(url, { ...options, headers });
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data.error) msg = data.error;
    } catch {}
    throw new Error(msg);
  }
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json();
  return res.text();
}

export function downloadWithAuth(url, filename) {
  return fetch(url, {
    headers: {
      'X-User-Role': currentRole,
      'X-User-Id': currentUserId
    }
  }).then(async res => {
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: 'Download failed' }));
      throw new Error(err.error || 'Download failed');
    }
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(a.href);
  });
}
