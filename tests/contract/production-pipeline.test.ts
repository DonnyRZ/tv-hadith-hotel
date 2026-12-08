import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const root = process.cwd();
const workflowPath = resolve(root, '.github/workflows/ci.yml');
const workflowSource = readFileSync(workflowPath, 'utf8');
const workflow = parse(workflowSource) as {
  on?: {
    push?: { branches?: string[]; tags?: string[] };
    pull_request?: { branches?: string[] };
    workflow_dispatch?: unknown;
  };
  jobs?: Record<string, { environment?: string; 'runs-on'?: string[]; needs?: string[] }>;
};

describe('EGI TV production pipeline', () => {
  it('has only main PR and production push triggers', () => {
    expect(workflow.on?.pull_request?.branches).toEqual(['main']);
    expect(workflow.on?.push?.branches).toEqual(['main']);
    expect(workflow.on?.push?.tags).toBeUndefined();
    expect(workflow.on?.workflow_dispatch).toBeUndefined();
    expect(workflowSource).not.toMatch(/\b(master|develop|staging|stage)\b/iu);
  });

  it('keeps PR checks away from the production runner', () => {
    expect(workflow.jobs?.['pr-checks']).toBeDefined();
    expect(workflow.jobs?.['deploy-production']?.environment).toBe('production');
    expect(workflow.jobs?.['deploy-production']?.['runs-on']).toContain('egi-tv-deploy');
  });

  it('builds each service once and deploys its immutable digest', () => {
    expect(workflow.jobs?.['build-api']).toBeDefined();
    expect(workflow.jobs?.['build-staff-web']).toBeDefined();
    expect(workflow.jobs?.['build-guest-web']).toBeDefined();
    expect(workflow.jobs?.['deploy-production']?.needs).toEqual([
      'verify-pr-source',
      'build-api',
      'build-staff-web',
      'build-guest-web',
    ]);
    expect(workflowSource).toContain('API_IMAGE_DIGEST');
    expect(workflowSource).toContain('STAFF_WEB_IMAGE_DIGEST');
    expect(workflowSource).toContain('GUEST_WEB_IMAGE_DIGEST');
    expect(workflowSource).toContain('needs.verify-pr-source.outputs.pr_created_at');
    expect(workflowSource).toContain('vars.APP_URL');
  });

  it('guards production deployment with merged-PR provenance, health checks, and rollback', () => {
    const provenance = readFileSync(resolve(root, 'tools/require-merged-pr.mjs'), 'utf8');
    const deployment = readFileSync(
      resolve(root, 'infrastructure/deploy/publish-production.sh'),
      'utf8',
    );
    const compose = readFileSync(
      resolve(root, 'infrastructure/deploy/compose.production.yml'),
      'utf8',
    );

    expect(provenance).toContain("pullRequest.base?.ref === 'main'");
    expect(provenance).toContain('merged_at');
    expect(provenance).toContain("check.name === 'PR checks'");
    expect(provenance).toContain("conclusion !== 'success'");
    expect(deployment).toContain('/var/www/egi-tv');
    expect(deployment).toContain('flock -n');
    expect(deployment).toContain('Automatic rollback');
    expect(deployment).not.toMatch(
      /five-minute|seven-minute|hard ceiling|assert_end_to_end_ceiling|e2e_target_seconds|e2e_hard_ceiling_seconds/iu,
    );
    expect(deployment).toContain('PR-to-production elapsed:');
    expect(deployment).toContain('tools/verify-production-runtime.mjs');
    expect(compose).toContain('condition: service_healthy');
    expect(compose).toContain('host.docker.internal:host-gateway');
    expect(deployment).toContain('/var/www/egi-tv/shared/infra.env');
    expect(compose).toContain(
      'redis:7.4-alpine@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe',
    );
    expect(compose).toContain(
      'docker.io/pgsty/silo:RELEASE.2026-11-12T00-00-00Z@sha256:c20d112390b9a9ce8c11b8af95ad35bcaa62f4759663c09c936cd8d2b511f329',
    );
    expect(compose).not.toMatch(/postgres:\s*\n\s*image:/u);

    const bootstrap = readFileSync(
      resolve(root, 'infrastructure/deploy/bootstrap-shared-postgres.sh'),
      'utf8',
    );
    expect(bootstrap).toContain('CREATE ROLE egi_tv');
    expect(bootstrap).toContain('createdb -p 5432 -O egi_tv egi_tv');
  });

  it('contains no legacy hosted-service pipeline references', () => {
    const retiredProviderName = ['rail', 'way'].join('');
    expect(workflowSource.toLowerCase()).not.toContain(retiredProviderName);
    expect(workflowSource).not.toMatch(/tv-v\*|workflow_dispatch/iu);
    expect(
      readFileSync(resolve(root, '.github/actions/build-and-push/action.yml'), 'utf8'),
    ).toContain('cache-to: type=gha,mode=max');
  });
});
