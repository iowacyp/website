const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { handler: subscribe } = require('./subscribe-proxy');

const signupPath = '/build-your-future/';
const gamePath = '/build-your-future/game/';
const cookieName = '__Host-build-your-future';
const accessSeconds = 30 * 24 * 60 * 60;
const privateDirectory = path.resolve('netlify/private/build-your-future');
const noCache = { 'cache-control': 'private, no-store' };

function sign(expiration, secret) {
  return crypto.createHmac('sha256', secret)
    .update(`build-your-future-access.${expiration}`)
    .digest('base64url');
}

function hasAccess(headers, secret) {
  const cookie = String(headers?.cookie || '').split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${cookieName}=`));
  const value = cookie?.slice(cookieName.length + 1) || '';
  const match = /^(\d{10})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!secret || !match || Number(match[1]) <= Date.now() / 1000) return false;
  return crypto.timingSafeEqual(Buffer.from(match[2]), Buffer.from(sign(match[1], secret)));
}

function redirect(location, headers = {}) {
  return { statusCode: 303, headers: { ...noCache, ...headers, location }, body: '' };
}

function signupError(statusCode) {
  return {
    statusCode,
    headers: { ...noCache, 'content-type': 'text/html; charset=utf-8' },
    body: '<!doctype html><html lang="en"><meta charset="utf-8"><title>Build Your Future signup</title><h1>We couldn’t complete your signup</h1><p>Please check your details and try again.</p><p><a href="/build-your-future/">Return to signup</a></p></html>',
  };
}

exports.handler = async (event) => {
  const secret = (process.env.PUBLIC_SUBSCRIBE_SHARED_SECRET || '').trim();
  if (event.httpMethod === 'POST') {
    const contentType = event.headers?.['content-type'] || '';
    if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(contentType)) return signupError(415);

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
        tags: ['build-your-future-access', 'website-gate'],
      }),
    });
    if (response.statusCode !== 200) return signupError(response.statusCode);
    if (JSON.parse(response.body).action === 'ignored') return redirect(signupPath);

    const expiration = Math.floor(Date.now() / 1000) + accessSeconds;
    return redirect(gamePath, {
      'set-cookie': `${cookieName}=${expiration}.${sign(expiration, secret)}; Path=/; Max-Age=${accessSeconds}; Secure; HttpOnly; SameSite=Lax`,
    });
  }

  if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
    return { statusCode: 405, headers: { ...noCache, allow: 'GET, HEAD, POST' }, body: '' };
  }
  if (!hasAccess(event.headers, secret)) return redirect(signupPath);

  const filename = event.queryStringParameters?.page === 'play' ? 'play.html' : 'index.html';
  return {
    statusCode: 200,
    headers: { ...noCache, 'content-type': 'text/html; charset=utf-8' },
    body: event.httpMethod === 'HEAD' ? '' : await fs.readFile(path.join(privateDirectory, filename), 'utf8'),
  };
};
