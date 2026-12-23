// CYP Arcade access: one family signup unlocks every arcade game for a year.
// Like game-access.js, but the access token also carries the family's cyp-admin
// contact id, so play records sent from the arcade can be tied to the signup.
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { handleGameSignup } = require('../functions/subscribe-proxy');

const SIGNUP_PATH = '/arcade/';
const HOME_PATH = '/arcade/game/';
const COOKIE = '__Host-arcade';
const ACCESS_SECONDS = 365 * 24 * 60 * 60;
const noCache = { 'cache-control': 'private, no-store' };
const PAGES = {
  index: 'index.html',
  'worry-storm': 'worry-storm.html',
  'brave-quest': 'brave-quest.html',
  'hold-steady': 'hold-steady.html',
  'mission-ready': 'mission-ready.html',
  'outer-reach': 'outer-reach.html',
  'bridge-works': 'bridge-works.html',
  'light-fingers': 'light-fingers.html',
  'far-beacon': 'far-beacon.html',
  questions: 'questions.html',
};
const privateDirectory = path.resolve(__dirname, '..', 'private', 'arcade');

const secretFromEnv = () => (process.env.PUBLIC_SUBSCRIBE_SHARED_SECRET || '').trim();
const sign = (expiration, familyId, secret) => crypto.createHmac('sha256', secret)
  .update(`arcade-access.${expiration}.${familyId}`).digest('base64url');

// Token: "<expiration>.<familyId>.<signature>"
function makeToken(familyId, secret, seconds = ACCESS_SECONDS) {
  const expiration = Math.floor(Date.now() / 1000) + seconds;
  return `${expiration}.${familyId}.${sign(expiration, familyId, secret)}`;
}
function readToken(value, secret) {
  const match = /^(\d{10})\.([A-Za-z0-9_-]{1,64})\.([A-Za-z0-9_-]{43})$/.exec(value || '');
  if (!secret || !match || Number(match[1]) <= Date.now() / 1000) return null;
  const expected = Buffer.from(sign(match[1], match[2], secret));
  const given = Buffer.from(match[3]);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  return { expiration: Number(match[1]), familyId: match[2], token: value };
}
function tokenFromHeaders(headers, secret) {
  const cookie = String(headers?.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith(`${COOKIE}=`));
  return readToken(cookie ? cookie.slice(COOKIE.length + 1) : '', secret);
}
// For other functions (arcade-play): the signed-in family's id, or null.
function familyFromHeaders(headers) {
  const found = tokenFromHeaders(headers, secretFromEnv());
  return found ? found.familyId : null;
}

const cookieHeader = (token, seconds) => `${COOKIE}=${token}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
const redirect = (location, headers = {}) => ({ statusCode: 303, headers: { ...noCache, ...headers, location }, body: '' });
function signupError(statusCode, message) {
  return {
    statusCode,
    headers: { ...noCache, 'content-type': 'text/html; charset=utf-8' },
    body: `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CYP Arcade signup</title><h1>We couldn’t complete your signup</h1><p>${message || 'Please check your details and try again.'}</p><p><a href="${SIGNUP_PATH}">Return to signup</a></p></html>`,
  };
}
function familyIdFrom(contactId) {
  const id = String(contactId || '').trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : `anon-${crypto.randomBytes(9).toString('base64url')}`;
}
function pageFor(event) {
  const asked = event.queryStringParameters?.page;
  if (asked) return asked;
  // Rewrite rules may not pass their own query string along, so read the page from the address too.
  const requested = [event.path, event.rawUrl && new URL(event.rawUrl).pathname].filter(Boolean).join(' ');
  if (/\/arcade\/game\/(app\/[^/\s]+\/)?manifest\.webmanifest(\s|$)/.test(requested)) return 'manifest';
  if (/\/arcade\/game\/app\/[^/\s]+\//.test(requested)) return 'app';
  if (/\/arcade\/game\/questions\.html(\s|$)/.test(requested)) return 'questions';
  const game = /\/arcade\/game\/(worry-storm|brave-quest|hold-steady|mission-ready|outer-reach|bridge-works|light-fingers|far-beacon)\/?(\s|$)/.exec(requested);
  return game ? game[1] : 'index';
}
function appTokenFor(event) {
  const requested = [event.path, event.rawUrl && new URL(event.rawUrl).pathname].filter(Boolean).join(' ');
  const match = /\/arcade\/game\/app\/([^/\s]+)\//.exec(requested);
  return event.queryStringParameters?.app || (match ? decodeURIComponent(match[1]) : '');
}

async function handler(event) {
  const secret = secretFromEnv();

  if (event.httpMethod === 'POST') {
    const contentType = event.headers?.['content-type'] || '';
    if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(contentType)) return signupError(415);
    const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
    const form = new URLSearchParams(body);
    if (!['on', 'true', 'yes', '1'].includes(String(form.get('records_consent') || '').toLowerCase())) {
      return signupError(400, 'Please check the box to share your child’s first name with Iowa CYP for program records.');
    }
    const response = await handleGameSignup({
      ...event,
      isBase64Encoded: false,
      body: JSON.stringify({
        email: form.get('email'),
        age_0_5: form.get('age_0_5'),
        age_6_11: form.get('age_6_11'),
        age_12_17: form.get('age_12_17'),
        affiliation: form.get('affiliation'),
        service_area: form.get('service_area'),
        consent: form.get('consent'),
        'bot-field': form.get('bot-field'),
        tags: ['arcade-access', 'virtual-programming-game', 'website-gate', 'arcade-records-consent'],
      }),
    });
    if (response.statusCode !== 200) return signupError(response.statusCode);
    const result = JSON.parse(response.body);
    if (result.action === 'ignored') return redirect(SIGNUP_PATH);
    if (!secret) return signupError(500);
    return redirect(HOME_PATH, { 'set-cookie': cookieHeader(makeToken(familyIdFrom(result.contact_id), secret), ACCESS_SECONDS) });
  }

  if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
    return { statusCode: 405, headers: { ...noCache, allow: 'GET, HEAD, POST' }, body: '' };
  }
  const page = pageFor(event);
  if (page === 'access') {
    return { statusCode: tokenFromHeaders(event.headers, secret) ? 204 : 401, headers: noCache, body: '' };
  }

  // The install manifest is public. Given a family's token, its start address carries that token,
  // because an iPhone home-screen app does not share Safari's cookies.
  if (page === 'manifest') {
    const manifest = JSON.parse(await fs.readFile(path.join(privateDirectory, 'manifest.webmanifest'), 'utf8'));
    const appToken = readToken(appTokenFor(event), secret);
    manifest.id = HOME_PATH;
    manifest.scope = HOME_PATH;
    manifest.start_url = appToken ? `${HOME_PATH}app/${appToken.token}/` : HOME_PATH;
    return {
      statusCode: 200,
      headers: { ...noCache, 'content-type': 'application/manifest+json; charset=utf-8' },
      body: event.httpMethod === 'HEAD' ? '' : JSON.stringify(manifest, null, 2),
    };
  }

  // An installed app opening for the first time: sign this browser in.
  if (page === 'app') {
    const appToken = readToken(appTokenFor(event), secret);
    if (!appToken) return redirect(SIGNUP_PATH);
    const seconds = appToken.expiration - Math.floor(Date.now() / 1000);
    return redirect(HOME_PATH, { 'referrer-policy': 'no-referrer', 'set-cookie': cookieHeader(appToken.token, seconds) });
  }

  // Pages load shared files by relative path, so they must be addressed with a trailing slash.
  const pathname = event.rawUrl ? new URL(event.rawUrl).pathname : String(event.path || '');
  if (/^\/arcade\/game(\/(worry-storm|brave-quest|hold-steady|mission-ready|outer-reach|bridge-works|light-fingers|far-beacon))?$/.test(pathname)) return redirect(`${pathname}/`);

  const access = tokenFromHeaders(event.headers, secret);
  if (!access) return redirect(SIGNUP_PATH);

  const filename = Object.hasOwn(PAGES, page) ? PAGES[page] : PAGES.index;
  const headers = { ...noCache, 'content-type': 'text/html; charset=utf-8' };
  if (event.httpMethod === 'HEAD') return { statusCode: 200, headers, body: '' };
  const file = await fs.readFile(path.join(privateDirectory, filename), 'utf8');
  // Point the arcade at a manifest that knows this family's access, so an installed app opens straight in.
  const body = file.replace('<link rel="manifest" href="manifest.webmanifest">', `<link rel="manifest" href="${HOME_PATH}app/${access.token}/manifest.webmanifest">`);
  return { statusCode: 200, headers, body };
}

module.exports = { handler, familyFromHeaders, makeToken, readToken, COOKIE };
