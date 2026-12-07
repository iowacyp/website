const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { handler: subscribe } = require('../functions/subscribe-proxy');

const accessSeconds = 30 * 24 * 60 * 60;
const noCache = { 'cache-control': 'private, no-store' };

function sign(cookieName, expiration, secret) {
  // Keep existing Build Your Future cookies valid.
  const purpose = cookieName.slice('__Host-'.length) + '-access';
  return crypto.createHmac('sha256', secret)
    .update(`${purpose}.${expiration}`)
    .digest('base64url');
}

function hasAccess(headers, cookieName, secret) {
  const cookie = String(headers?.cookie || '').split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const value = cookie?.slice(cookieName.length + 1) || '';
  const match = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!secret || !match || Number(match[1]) <= Date.now() / 1000) return false;
  return crypto.timingSafeEqual(Buffer.from(match[2]), Buffer.from(sign(cookieName, match[1], secret)));
}

function redirect(location, headers = {}) {
  return { statusCode: 303, headers: { ...noCache, ...headers, location }, body: '' };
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
  const privateDirectory = path.resolve('netlify/private', slug);

  return async (event) => {
    const secret = (process.env.PUBLIC_SUBSCRIBE_SHARED_SECRET || '').trim();
    if (event.httpMethod === 'POST') {
      const contentType = event.headers?.['content-type'] || '';
      if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(contentType)) return signupError(415, signupPath);

      const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
      const form = new URLSearchParams(body);
      const response = await subscribe({
        ...event,
        isBase64Encoded: false,
        body: JSON.stringify({
          email: form.get('email'),
          affiliation: form.get('affiliation'),
          service_area: form.get('service_area'),
          consent: form.get('consent'),
          'bot-field': form.get('bot-field'),
          tags: [`${slug}-access`, 'website-gate'],
        }),
      });
      if (response.statusCode !== 200) return signupError(response.statusCode, signupPath);
      if (JSON.parse(response.body).action === 'ignored') return redirect(signupPath);

      const expiration = Math.floor(Date.now() / 1000) + accessSeconds;
      return redirect(gamePath, {
        'set-cookie': `${cookieName}=${expiration}.${sign(cookieName, expiration, secret)}; Path=/; Max-Age=${accessSeconds}; Secure; HttpOnly; SameSite=Lax`,
      });
    }

    if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
      return { statusCode: 405, headers: { ...noCache, allow: 'GET, HEAD, POST' }, body: '' };
    }
    if (!hasAccess(event.headers, cookieName, secret)) return redirect(signupPath);

    const page = event.queryStringParameters?.page;
    const filename = Object.hasOwn(pages, page) ? pages[page] : pages.index;
    const pdf = filename.endsWith('.pdf');
    const headers = {
      ...noCache,
      'content-type': pdf ? 'application/pdf' : 'text/html; charset=utf-8',
    };
    if (event.httpMethod === 'HEAD') return { statusCode: 200, headers, body: '' };

    const file = await fs.readFile(path.join(privateDirectory, filename));
    return {
      statusCode: 200,
      headers,
      isBase64Encoded: pdf,
      body: file.toString(pdf ? 'base64' : 'utf8'),
    };
  };
}

module.exports = { createGameAccess };
