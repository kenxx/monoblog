import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step {
  name?: string;
  uses?: string;
  with?: Record<string, string>;
  run?: string;
  'working-directory'?: string;
  if?: string;
  env?: Record<string, string>;
  'continue-on-error'?: boolean;
}

interface Job {
  needs?: string[];
  if?: string;
  steps: Step[];
  'continue-on-error'?: boolean;
}

const workflow = parse(readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')) as {
  jobs: Record<string, Job>;
};

describe('CI gates', () => {
  it('audits all locked dependencies independently of code and integration checks', () => {
    const audit = workflow.jobs.audit;
    expect(audit.needs).toBeUndefined();
    expect(audit.if).toBeUndefined();
    expect(audit['continue-on-error']).toBeUndefined();
    const root = audit.steps.find((step) => step.name === 'Audit release tooling lockfile');
    expect(root?.run).toBe('pnpm audit');
    expect(root?.if).toBeUndefined();
    expect(root?.['continue-on-error']).toBeUndefined();
    const web = audit.steps.find((step) => step.name === 'Audit committed npm lockfile');
    expect(web?.run).toBe('pnpm audit');
    expect(web?.['working-directory']).toBe('web');
    expect(web?.if).toBe('${{ !cancelled() }}');
    expect(web?.['continue-on-error']).toBeUndefined();
    const rust = audit.steps.find((step) => step.with?.command === 'check advisories');
    expect(rust?.uses).toMatch(/^EmbarkStudios\/cargo-deny-action@[0-9a-f]{40}$/);
    expect(rust?.with?.arguments).toContain('--locked');
    expect(rust?.if).toBe('${{ !cancelled() }}');
    expect(rust?.['continue-on-error']).toBeUndefined();
  });

  it('runs API, publishing and browser integration after compilation without waiting for the audit', () => {
    const validation = workflow.jobs.validation;
    expect(validation.needs).toBeUndefined();
    expect(validation['continue-on-error']).toBeUndefined();
    const compilation = validation.steps.findIndex((step) => step.run?.includes('pnpm build'));
    const engines = validation.steps.findIndex((step) => step.run?.includes('playwright install'));
    const integration = validation.steps.findIndex(
      (step) => step.run === 'node scripts/smoke-test.mjs --skip-code-build --browser',
    );
    expect(compilation).toBeGreaterThanOrEqual(0);
    expect(engines).toBeGreaterThan(compilation);
    expect(integration).toBeGreaterThan(engines);
    expect(validation.steps[integration].if).toBeUndefined();
    expect(validation.steps[integration]['continue-on-error']).toBeUndefined();
    expect(validation.steps.some((step) => step.run?.includes('pnpm audit'))).toBe(false);
  });

  it('always runs the existing check gate and passes only when both jobs succeed', () => {
    const gate = workflow.jobs.check;
    expect(gate.needs).toEqual(['validation', 'audit']);
    expect(gate.if).toBe('${{ always() }}');
    expect(gate['continue-on-error']).toBeUndefined();
    expect(gate.steps).toHaveLength(1);
    const step = gate.steps[0];
    expect(step.env).toEqual({
      VALIDATION_RESULT: '${{ needs.validation.result }}',
      AUDIT_RESULT: '${{ needs.audit.result }}',
    });
    expect(step.if).toBeUndefined();
    expect(step['continue-on-error']).toBeUndefined();
    expect(step.run).toBeDefined();
    for (const validation of ['success', 'failure', 'cancelled', 'skipped']) {
      for (const audit of ['success', 'failure', 'cancelled', 'skipped']) {
        const result = spawnSync('bash', ['-e', '-c', step.run!], {
          env: { ...process.env, VALIDATION_RESULT: validation, AUDIT_RESULT: audit },
        });
        expect(result.error).toBeUndefined();
        expect(result.status === 0, `${validation}/${audit}`).toBe(validation === 'success' && audit === 'success');
      }
    }
  });
});
