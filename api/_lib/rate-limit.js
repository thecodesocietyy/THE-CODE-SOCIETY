import { createHash } from 'node:crypto';

const memoryStore = globalThis.__tcsRateLimitStore || (globalThis.__tcsRateLimitStore = new Map());

function getClientKey(req, scope) {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = (Array.isArray(forwarded) ? forwarded[0] : String(forwarded || '').split(',')[0]).trim()
    || req.headers['x-real-ip']
    || 'unknown';
  const digest = createHash('sha256').update(String(ip)).digest('hex').slice(0, 32);
  return `tcs:rl:${scope}:${digest}`;
}

async function distributedIncrement(key, windowSeconds) {
  const base = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, '');
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!base || !token) return null;

  const headers = { Authorization: `Bearer ${token}` };
  const response = await fetch(`${base}/incr/${encodeURIComponent(key)}`, { headers });
  if (!response.ok) throw new Error('Rate-limit store unavailable');
  const payload = await response.json();
  const count = Number(payload.result);
  if (!Number.isFinite(count)) throw new Error('Invalid rate-limit response');
  if (count === 1) {
    await fetch(`${base}/expire/${encodeURIComponent(key)}/${windowSeconds}`, { headers });
  }
  return count;
}

export async function enforceRateLimit(req, scope, { limit = 5, windowSeconds = 900 } = {}) {
  const key = getClientKey(req, scope);
  try {
    const distributedCount = await distributedIncrement(key, windowSeconds);
    if (distributedCount !== null) {
      return { allowed: distributedCount <= limit, remaining: Math.max(0, limit - distributedCount), distributed: true };
    }
  } catch {
    // Fall back to a per-instance guard if the optional Redis service is temporarily unavailable.
  }

  const now = Date.now();
  const current = memoryStore.get(key);
  if (!current || current.resetAt <= now) {
    memoryStore.set(key, { count: 1, resetAt: now + windowSeconds * 1000 });
    return { allowed: true, remaining: limit - 1, distributed: false };
  }
  current.count += 1;
  if (memoryStore.size > 5000) {
    for (const [storedKey, value] of memoryStore) if (value.resetAt <= now) memoryStore.delete(storedKey);
  }
  return { allowed: current.count <= limit, remaining: Math.max(0, limit - current.count), distributed: false };
}
