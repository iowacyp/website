// CYP Arcade play records -> cyp-admin, for monthly program reporting.
// The browser posts { records: [...] }. Only signed-in families (arcade cookie) are accepted.
// Each record: child_id, child_name (first name), age_group, game, month, sessions, first_played, last_played.
// Forwarded with the same HMAC signature scheme as signups (PUBLIC_SUBSCRIBE_SHARED_SECRET).
const crypto = require('node:crypto');
const { familyFromHeaders } = require('../lib/arcade-access');

const DEFAULT_ADMIN_URL = 'https://cyp-admin.netlify.app/.netlify/functions/public-arcade-play';
const DEFAULT_SOURCE = 'www.iowacyp.com';
// clearstone has left the arcade. Its key stays so plays already saved on a device are still reported.
const GAMES = new Set(['worryStorm', 'braveQuest', 'holdSteady', 'missionReady', 'outerReach', 'bridgeWorks', 'lightFingers', 'clearstone', 'farBeacon']);
const AGE_GROUPS = new Set(['little', 'middle', 'teen']);
const MAX_RECORDS = 50;
const RATE = new Map(); // family -> { start, count }

const json = (statusCode, payload) => ({ statusCode, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, body: JSON.stringify(payload) });

function rateOk(key, limit = 60, windowMs = 10 * 60 * 1000) {
  const now = Date.now(); const cur = RATE.get(key);
  if (!cur || now - cur.start > windowMs) RATE.set(key, { start: now, count: 1 }); else cur.count += 1;
  for (const [k, v] of RATE) if (now - v.start > windowMs) RATE.delete(k);
  return RATE.get(key).count <= limit;
}
const isoOrNull = (value) => { const t = Date.parse(value); return Number.isFinite(t) ? new Date(t).toISOString() : null; };

function cleanRecord(r) {
  if (!r || typeof r !== 'object') return null;
  const childId = String(r.child_id || '');
  const name = String(r.child_name || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const month = String(r.month || '');
  const sessions = Number(r.sessions);
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(childId) || !name || !GAMES.has(r.game) || !/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return null;
  if (!Number.isInteger(sessions) || sessions < 1 || sessions > 100000) return null;
  return {
    child_id: childId,
    child_name: name,
    age_group: AGE_GROUPS.has(r.age_group) ? r.age_group : null,
    game: r.game,
    month,
    sessions,
    first_played: isoOrNull(r.first_played),
    last_played: isoOrNull(r.last_played),
  };
}

exports.handler = async (event) => {
  if (event.httpMethod !== 'POST') return json(405, { ok: false, error: 'Use POST.' });
  const secret = (process.env.PUBLIC_SUBSCRIBE_SHARED_SECRET || '').trim();
  if (!secret) return json(500, { ok: false, error: 'Not configured.' });
  const familyId = familyFromHeaders(event.headers);
  if (!familyId) return json(401, { ok: false, error: 'Sign up for the CYP Arcade first.' });
  if (!rateOk(familyId)) return json(429, { ok: false, error: 'Too many requests. Try again later.' });

  let body;
  try { body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '{}')); } catch (_e) { return json(400, { ok: false, error: 'Invalid JSON.' }); }
  const raw = Array.isArray(body?.records) ? body.records : [];
  if (!raw.length || raw.length > MAX_RECORDS) return json(400, { ok: false, error: `Send 1 to ${MAX_RECORDS} records.` });
  const records = raw.map(cleanRecord).filter(Boolean);
  if (!records.length) return json(400, { ok: false, error: 'No valid records.' });

  const payload = {
    family_id: familyId,
    source: (process.env.PUBLIC_SUBSCRIBE_SOURCE || '').trim() || DEFAULT_SOURCE,
    submitted_at: new Date().toISOString(),
    records,
  };
  const payloadString = JSON.stringify(payload);
  const timestamp = String(Date.now());
  const signature = crypto.createHmac('sha256', secret).update(`${timestamp}.${payloadString}`).digest('hex');
  const endpoint = (process.env.ADMIN_ARCADE_PLAY_URL || '').trim() || DEFAULT_ADMIN_URL;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-subscribe-source': payload.source,
        'x-subscribe-timestamp': timestamp,
        'x-subscribe-signature': `sha256=${signature}`,
      },
      body: payloadString,
    });
    let result = {};
    try { result = await response.json(); } catch (_e) { result = {}; }
    if (!response.ok || result?.ok !== true) {
      console.error('arcade-play forwarding failure', { status: response.status, endpoint, familyId });
      return json(502, { ok: false, error: 'Could not save play records right now.' });
    }
    return json(200, { ok: true, saved: records.length, skipped: raw.length - records.length });
  } catch (error) {
    console.error('arcade-play unexpected failure', { message: String(error?.message || error), endpoint, familyId });
    return json(502, { ok: false, error: 'Could not save play records right now.' });
  }
};
