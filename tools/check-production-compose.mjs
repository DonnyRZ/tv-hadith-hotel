/* global console */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const composeFile = resolve(root, 'infrastructure/deploy/compose.production.yml');
const envFile = resolve(root, '.env.example');
const scratch = mkdtempSync(resolve(tmpdir(), 'egi-tv-compose-'));
const values = [
  'API_IMAGE=ghcr.io/example/egi-tv-api:sha-0000000000000000000000000000000000000000',
  'STAFF_WEB_IMAGE=ghcr.io/example/egi-tv-staff-web:sha-0000000000000000000000000000000000000000',
  'GUEST_WEB_IMAGE=ghcr.io/example/egi-tv-guest-web:sha-0000000000000000000000000000000000000000',
  'RELEASE_SHA=0000000000000000000000000000000000000000',
  `EGI_TV_API_ENV_FILE=${envFile.replaceAll('\\', '/')}`,
  `EGI_TV_INFRA_ENV_FILE=${envFile.replaceAll('\\', '/')}`,
  'API_HOST_PORT=14300',
  'STAFF_WEB_HOST_PORT=14310',
  'GUEST_WEB_HOST_PORT=14320',
].join('\n');
const interpolationFile = resolve(scratch, 'compose.env');

try {
  writeFileSync(interpolationFile, `${values}\n`, { mode: 0o600 });
  execFileSync(
    'docker',
    ['compose', '--env-file', interpolationFile, '-f', composeFile, 'config', '--quiet'],
    { cwd: root, stdio: 'inherit' },
  );
  console.log('Production Compose configuration is valid.');
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
