/* global AbortSignal, console, fetch, process, URL */

const timeoutMs = 8_000;

function readOption(name, fallback = undefined) {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  const value = process.argv[index + 1];
  if (!value || value.startsWith('--')) throw new Error(`${name} requires a value.`);
  return value;
}

function parseUrl(name) {
  const raw = readOption(name);
  if (!raw) throw new Error(`Missing required option ${name}.`);
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol))
    throw new Error(`${name} must use HTTP or HTTPS.`);
  if (url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must not include credentials, a query, or a fragment.`);
  }
  url.pathname = url.pathname.replace(/\/+$/u, '');
  return url;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function get(url) {
  return fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
}

async function checkHtml(url, label) {
  const response = await get(url);
  const contentType = response.headers.get('content-type') ?? '';
  const body = await response.text();
  assert(response.status === 200, `${label} root returned HTTP ${response.status}.`);
  assert(contentType.toLowerCase().includes('text/html'), `${label} root did not return HTML.`);
  assert(
    /<!doctype html>/iu.test(body),
    `${label} root returned an empty or invalid HTML document.`,
  );
}

async function checkHealth(url, label, expectedRelease) {
  const response = await get(url);
  const contentType = response.headers.get('content-type') ?? '';
  assert(response.status === 200, `${label} returned HTTP ${response.status}.`);
  assert(contentType.toLowerCase().includes('application/json'), `${label} did not return JSON.`);
  const health = await response.json();
  assert(health?.status === 'ok', `${label} status is not ok.`);
  assert(health?.service === 'room-service-api', `${label} is not the room-service API.`);
  assert(health?.environment === 'production', `${label} is not production.`);
  assert(health?.releaseId === expectedRelease, `${label} has a mismatched release ID.`);
  for (const dependency of ['database', 'mediaStorage', 'redis', 'realtime']) {
    assert(
      health?.dependencies?.[dependency] === 'ok',
      `${label} dependency ${dependency} is not ok.`,
    );
  }
}

const api = parseUrl('--api-url');
const staff = parseUrl('--staff-url');
const guest = parseUrl('--guest-url');
const releaseId = readOption('--release-id');
if (!/^[a-f0-9]{40}$/u.test(releaseId ?? ''))
  throw new Error('--release-id must be a full commit SHA.');

await checkHealth(new URL('/api/v1/health', api), 'Direct API health', releaseId);
await checkHtml(new URL('/', staff), 'Staff Web');
await checkHealth(new URL('/api/v1/health', staff), 'Staff Web API proxy', releaseId);
await checkHtml(new URL('/', guest), 'Guest Web');
await checkHealth(new URL('/api/v1/health', guest), 'Guest Web API proxy', releaseId);

const publicStaffRaw = readOption('--public-staff-url');
if (publicStaffRaw) {
  const publicStaff = new URL(publicStaffRaw);
  assert(publicStaff.protocol === 'https:', 'Public Staff URL must use HTTPS in production.');
  assert(
    !publicStaff.username && !publicStaff.password && !publicStaff.search && !publicStaff.hash,
    'Public Staff URL must not contain credentials, a query, or a fragment.',
  );
  await checkHtml(new URL('/', publicStaff), 'Public Staff Web');
  await checkHealth(new URL('/api/v1/health', publicStaff), 'Public Staff API proxy', releaseId);
}

console.log(`Production runtime is healthy for release ${releaseId}.`);
