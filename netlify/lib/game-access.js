const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { handleGameSignup } = require('../functions/subscribe-proxy');
const leadershipReview = require('./leadership-review.json');

// Families who sign up once should not be asked again for a year.
const accessSeconds = 365 * 24 * 60 * 60;
const noCache = { 'cache-control': 'private, no-store' };

function sign(cookieName, expiration, secret) {
  // Keep existing Build Your Future cookies valid.
  const purpose = cookieName.slice('__Host-'.length) + '-access';
  return crypto.createHmac('sha256', secret)
    .update(`${purpose}.${expiration}`)
    .digest('base64url');
}

// An access token is the cookie's value: "<expiration>.<signature>".
function validToken(value, cookieName, secret) {
  const match = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(value || '');
  if (!secret || !match || Number(match[1]) <= Date.now() / 1000) return false;
  return crypto.timingSafeEqual(Buffer.from(match[2]), Buffer.from(sign(cookieName, match[1], secret)));
}

function accessToken(headers, cookieName, secret) {
  const cookie = String(headers?.cookie || '').split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const value = cookie?.slice(cookieName.length + 1) || '';
  return validToken(value, cookieName, secret) ? value : '';
}

function hasAccess(headers, cookieName, secret) {
  return Boolean(accessToken(headers, cookieName, secret));
}

function redirect(location, headers = {}) {
  return { statusCode: 303, headers: { ...noCache, ...headers, location }, body: '' };
}

function hasLeadershipLink(slug, token) {
  const expected = leadershipReview.digests[slug];
  if (!expected || !/^[A-Za-z0-9_-]{24}$/.test(token || '')) return false;
  if (Date.now() >= Date.parse(leadershipReview.expiresAt)) return false;
  const digest = crypto.createHash('sha256').update(token).digest();
  return crypto.timingSafeEqual(digest, Buffer.from(expected, 'hex'));
}

function accessCookie(cookieName, secret, seconds) {
  const expiration = Math.floor(Date.now() / 1000) + seconds;
  return `${cookieName}=${expiration}.${sign(cookieName, expiration, secret)}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`;
}

function signupError(statusCode, signupPath) {
  return {
    statusCode,
    headers: { ...noCache, 'content-type': 'text/html; charset=utf-8' },
    body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>Game signup</title><h1>We couldn’t complete your signup</h1><p>Please check your details and try again.</p><p><a href="${signupPath}">Return to signup</a></p></html>`,
  };
}

function createGameAccess(slug, pages) {
  const signupPath = `/${slug}/`;
  const gamePath = `${signupPath}game/`;
  const cookieName = `__Host-${slug}`;
  // Relative to this file, not the working directory: the bundle layout
  // differs between Netlify's Git builds and CLI deploys (lib/ and private/
  // are always siblings).
  const privateDirectory = path.resolve(__dirname, '..', 'private', slug);

  return async (event) => {
    const secret = (process.env.PUBLIC_SUBSCRIBE_SHARED_SECRET || '').trim();
    if (event.httpMethod === 'POST') {
      const contentType = event.headers?.['content-type'] || '';
      if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(contentType)) return signupError(415, signupPath);

      const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
      const form = new URLSearchParams(body);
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
          tags: [`${slug}-access`, 'virtual-programming-game', 'website-gate'],
        }),
      });
      if (response.statusCode !== 200) return signupError(response.statusCode, signupPath);
      if (JSON.parse(response.body).action === 'ignored') return redirect(signupPath);

      return redirect(gamePath, {
        'set-cookie': accessCookie(cookieName, secret, accessSeconds),
      });
    }

    if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
      return { statusCode: 405, headers: { ...noCache, allow: 'GET, HEAD, POST' }, body: '' };
    }
    if (event.queryStringParameters?.page === 'access') {
      return {
        statusCode: hasAccess(event.headers, cookieName, secret) ? 204 : 401,
        headers: noCache,
        body: '',
      };
    }

    // Rewrite rules may not pass their own query string along, so read the
    // page from the requested address too.
    const requested = [event.path, event.rawUrl && new URL(event.rawUrl).pathname].filter(Boolean).join(' ');
    const appMatch = /\/game\/app\/([^/\s]+)\//.exec(requested);
    const appToken = event.queryStringParameters?.app || (appMatch ? decodeURIComponent(appMatch[1]) : '');
    let page = event.queryStringParameters?.page;
    if (!page) {
      if (/\/game\/(app\/[^/\s]+\/)?manifest\.webmanifest(\s|$)/.test(requested)) page = 'manifest';
      else if (appMatch) page = 'app';
      else if (/\/game\/play\.html(\s|$)/.test(requested) && pages.play) page = 'play';
      else if (/\/game\/handout\.pdf(\s|$)/.test(requested) && pages.handout) page = 'handout';
    }

    if (event.httpMethod === 'GET' && secret && hasLeadershipLink(slug, event.queryStringParameters?.review)
      && !(page === 'play' && hasAccess(event.headers, cookieName, secret))) {
      const headers = { 'referrer-policy': 'no-referrer' };
      if (!hasAccess(event.headers, cookieName, secret)) {
        const remainingSeconds = Math.ceil((Date.parse(leadershipReview.expiresAt) - Date.now()) / 1000);
        headers['set-cookie'] = accessCookie(cookieName, secret, Math.min(86400, remainingSeconds));
      }
      return redirect(pages.play ? `${gamePath}${pages.play}` : gamePath, headers);
    }

    // The install manifest is public. Given a family's access token, its start
    // address carries that token, because an iPhone home-screen app does not
    // share Safari's cookies and would otherwise open to the signup form.
    if (page === 'manifest') {
      const manifest = JSON.parse(await fs.readFile(path.join(privateDirectory, 'manifest.webmanifest'), 'utf8'));
      manifest.id = gamePath;
      manifest.scope = gamePath;
      manifest.start_url = validToken(appToken, cookieName, secret) ? `${gamePath}app/${appToken}/` : `${gamePath}${pages.play || ''}`;
      return {
        statusCode: 200,
        headers: { ...noCache, 'content-type': 'application/manifest+json; charset=utf-8' },
        body: event.httpMethod === 'HEAD' ? '' : JSON.stringify(manifest, null, 2),
      };
    }

    // An installed app opening for the first time: sign this browser in.
    if (page === 'app') {
      if (!validToken(appToken, cookieName, secret)) return redirect(signupPath);
      const seconds = Number(appToken.split('.')[0]) - Math.floor(Date.now() / 1000);
      return redirect(`${gamePath}${pages.play || ''}`, {
        'referrer-policy': 'no-referrer',
        'set-cookie': `${cookieName}=${appToken}; Path=/; Max-Age=${seconds}; Secure; HttpOnly; SameSite=Lax`,
      });
    }

    const token = accessToken(event.headers, cookieName, secret);
    if (!token) return redirect(signupPath);

    const filename = Object.hasOwn(pages, page) ? pages[page] : pages.index;
    const pdf = filename.endsWith('.pdf');
    const headers = {
      ...noCache,
      'content-type': pdf ? 'application/pdf' : 'text/html; charset=utf-8',
    };
    if (event.httpMethod === 'HEAD') return { statusCode: 200, headers, body: '' };

    const file = await fs.readFile(path.join(privateDirectory, filename));
    if (pdf) return { statusCode: 200, headers, isBase64Encoded: true, body: file.toString('base64') };

    // Point the page at a manifest that knows this family's access, so an
    // installed app opens straight to the game.
    const body = file.toString('utf8')
      .replace('<link rel="manifest" href="manifest.webmanifest">', `<link rel="manifest" href="${gamePath}app/${token}/manifest.webmanifest">`);
    return { statusCode: 200, headers, body };
  };
}

module.exports = { createGameAccess };
