import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, 'public');

try {
  const envFile = await fs.readFile(path.join(root, '.env'), 'utf8');
  for (const line of envFile.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match && process.env[match[1]] === undefined) process.env[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
} catch {
  // Environment variables may also be supplied by the shell or hosting platform.
}

const port = Number(process.env.PORT || 3000);
const clientId = process.env.STRAVA_CLIENT_ID;
const clientSecret = process.env.STRAVA_CLIENT_SECRET;
const appUrl = process.env.APP_URL || `http://localhost:${port}`;
let oauthState = '';
let tokens = null;

const fallbackZones = [100, 120, 140, 160, 180];
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

function sendJson(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

function redirect(response, location) {
  response.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  response.end();
}

async function getValidAccessToken() {
  if (!tokens) throw new Error('Strava ist noch nicht verbunden.');
  if (tokens.expires_at * 1000 > Date.now() + 60_000) return tokens.access_token;

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    refresh_token: tokens.refresh_token,
  });
  const response = await fetch('https://www.strava.com/oauth/token', { method: 'POST', body });
  const refreshed = await response.json();
  if (!response.ok) throw new Error(refreshed.message || 'Strava-Token konnte nicht erneuert werden.');
  tokens = refreshed;
  return tokens.access_token;
}

async function stravaGet(endpoint, accessToken) {
  const response = await fetch(`https://www.strava.com/api/v3${endpoint}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || `Strava-Anfrage fehlgeschlagen (${response.status}).`);
  return data;
}

function zoneMinutes(stream, bounds, duration) {
  const heartRates = stream?.heartrate?.data;
  const times = stream?.time?.data;
  if (!Array.isArray(heartRates) || !Array.isArray(times) || heartRates.length < 2) return null;
  const minutes = [0, 0, 0, 0, 0];
  for (let index = 0; index < heartRates.length - 1; index += 1) {
    const midpoint = (heartRates[index] + heartRates[index + 1]) / 2;
    const elapsed = Math.max(0, Math.min(30, times[index + 1] - times[index])) / 60;
    let zone = bounds.findIndex((limit) => midpoint < limit);
    if (zone < 0) zone = 4;
    minutes[zone] += elapsed;
  }
  const sum = minutes.reduce((total, value) => total + value, 0);
  if (sum === 0 && duration > 0) return null;
  return minutes.map((value) => Math.round(value * 10) / 10);
}

async function fetchActivities() {
  const accessToken = await getValidAccessToken();
  const activities = [];
  for (let page = 1; page <= 100; page += 1) {
    const batch = await stravaGet(`/athlete/activities?per_page=100&page=${page}`, accessToken);
    activities.push(...batch);
    if (batch.length < 100) break;
  }

  let bounds = fallbackZones;
  try {
    const profile = await stravaGet('/athlete/zones', accessToken);
    const limits = profile.heart_rate?.zones?.map((zone) => zone.max);
    if (limits?.length >= 5) bounds = limits.slice(0, 5);
  } catch {
    // Strava may not expose athlete zones; use conservative fallback thresholds.
  }

  const enrichable = activities.filter((activity) => activity.has_heartrate).slice(0, 20);
  const enriched = new Map();
  for (let index = 0; index < enrichable.length; index += 4) {
    const group = enrichable.slice(index, index + 4);
    const results = await Promise.all(group.map(async (activity) => {
      try {
        const stream = await stravaGet(`/activities/${activity.id}/streams?keys=time,heartrate&key_by_type=true`, accessToken);
        return [activity.id, zoneMinutes(stream, bounds, activity.moving_time)];
      } catch {
        return [activity.id, null];
      }
    }));
    results.forEach(([id, minutes]) => enriched.set(id, minutes));
  }

  return activities.map((activity) => ({
    id: `strava-${activity.id}`,
    externalId: activity.id,
    source: 'strava',
    title: activity.name,
    type: activity.sport_type || activity.type,
    date: activity.start_date,
    duration: Math.round(activity.moving_time / 60),
    distance: activity.distance,
    elevation: activity.total_elevation_gain,
    averageHeartRate: activity.average_heartrate || null,
    averagePower: activity.average_watts || null,
    zoneMinutes: enriched.get(activity.id) || null,
  }));
}

async function handle(request, response) {
  const url = new URL(request.url, appUrl);

  if (url.pathname === '/api/status') {
    return sendJson(response, 200, { configured: Boolean(clientId && clientSecret), connected: Boolean(tokens) });
  }

  if (url.pathname === '/auth/strava') {
    if (!clientId || !clientSecret) return redirect(response, '/?strava=missing-config');
    oauthState = randomBytes(24).toString('hex');
    const authorize = new URL('https://www.strava.com/oauth/authorize');
    authorize.search = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: `${appUrl}/auth/callback`,
      approval_prompt: 'auto',
      scope: 'read,activity:read_all',
      state: oauthState,
    });
    return redirect(response, authorize.toString());
  }

  if (url.pathname === '/auth/callback') {
    const incomingState = url.searchParams.get('state') || '';
    if (!oauthState || incomingState.length !== oauthState.length || !timingSafeEqual(Buffer.from(incomingState), Buffer.from(oauthState))) {
      return sendJson(response, 400, { error: 'OAuth-Prüfung fehlgeschlagen. Bitte erneut verbinden.' });
    }
    oauthState = '';
    if (url.searchParams.has('error')) return redirect(response, '/?strava=denied');
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code: url.searchParams.get('code') || '',
      grant_type: 'authorization_code',
    });
    const tokenResponse = await fetch('https://www.strava.com/oauth/token', { method: 'POST', body });
    const result = await tokenResponse.json();
    if (!tokenResponse.ok) return sendJson(response, 502, { error: result.message || 'Strava-Verbindung fehlgeschlagen.' });
    tokens = result;
    return redirect(response, '/?strava=connected');
  }

  if (url.pathname === '/api/activities') {
    try {
      return sendJson(response, 200, { activities: await fetchActivities(), syncedAt: new Date().toISOString() });
    } catch (error) {
      return sendJson(response, 401, { error: error.message });
    }
  }

  const requestedPath = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const filePath = path.resolve(publicDir, `.${requestedPath}`);
  if (!filePath.startsWith(`${publicDir}${path.sep}`)) return sendJson(response, 403, { error: 'Nicht erlaubt.' });
  try {
    const content = await fs.readFile(filePath);
    response.writeHead(200, { 'Content-Type': mimeTypes[path.extname(filePath)] || 'application/octet-stream' });
    response.end(content);
  } catch {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Nicht gefunden');
  }
}

http.createServer((request, response) => {
  handle(request, response).catch((error) => sendJson(response, 500, { error: error.message }));
}).listen(port, '127.0.0.1', () => {
  console.log(`A-Training läuft auf ${appUrl}`);
  if (!clientId || !clientSecret) console.log('Strava-OAuth ist noch nicht konfiguriert.');
});