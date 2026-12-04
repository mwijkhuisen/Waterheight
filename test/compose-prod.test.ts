import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { repoRoot } from './catalogue.ts';

// The production compose files carry nothing of the CI overlays (P12a, ADR-0019): no fake upstream, no extra CA, no
// /ci/ path; every service is bounded and hardened; the public api and caddy share at most half of the 4 vCPU so
// ingestion (capture, load, db) keeps the rest.

type Service = Record<string, unknown> & { image?: string };
const FILES = [
  'deploy/compose.yaml',
  'deploy/compose.owner.yaml',
  'deploy/compose.tunnel.yaml',
  'deploy/stats/compose.yaml',
];
const load = (rel: string) => {
  const text = readFileSync(join(repoRoot, rel), 'utf8');
  return {
    text,
    doc: parse(text, { merge: true, logLevel: 'silent' }) as { services: Record<string, Service>; networks?: object },
  };
};

describe.each(FILES)('%s', (rel) => {
  const { text, doc } = load(rel);
  const live = text
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');

  it('has no fake upstream, extra hosts, extra CA, CI path or swap override', () => {
    // memswap_limit is the CI stack's (#293): in production it would take the swap away and bring the OOM back.
    expect(live).not.toMatch(/extra_hosts|NODE_EXTRA_CA_CERTS|\/ci\/|memswap_limit/);
    for (const name of [...Object.keys(doc.services), ...Object.keys(doc.networks ?? {})])
      expect(name, name).not.toMatch(/^fake/);
  });

  it('bounds and hardens every service', () => {
    for (const [name, s] of Object.entries(doc.services)) {
      if (!s.image) continue; // an overlay of the db service adds networks only
      for (const key of ['mem_limit', 'cpus', 'pids_limit', 'restart'] as const)
        expect(s[key], `${name}.${key}`).toBeDefined();
      expect(s.read_only, `${name}.read_only`).toBe(true);
      expect(s.cap_drop, `${name}.cap_drop`).toEqual(['ALL']);
      expect(s.security_opt, `${name}.security_opt`).toContain('no-new-privileges:true');
    }
  });
});

// #293: the healthcheck runs inside each service's cgroup, every 5 s during start_period. Through main.js it loaded
// every role (138 MB RSS) and got the watchdog OOM-killed on hosts without swap; the CI stack runs it without swap.
describe('the Node healthcheck', () => {
  const ENTRY = ['CMD', '/nodejs/bin/node', '/app/apps/server/dist/healthcheck.js'];
  const imports = (rel: string) =>
    [...readFileSync(join(repoRoot, rel), 'utf8').matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((m) => m[1]);

  it('is the light entry for every Node service', () => {
    const checked: string[] = [];
    for (const rel of ['deploy/compose.yaml', 'deploy/compose.owner.yaml'])
      for (const [name, s] of Object.entries(load(rel).doc.services)) {
        const test = (s.healthcheck as { test?: string[] } | undefined)?.test;
        if (!test?.includes('/nodejs/bin/node')) continue;
        expect(test, `${rel} ${name}`).toEqual(ENTRY);
        checked.push(name);
      }
    expect(checked.sort()).toEqual(['api', 'api-owner', 'capture', 'load', 'publish', 'publish-owner', 'watchdog']);
  });

  it('imports only the heartbeat, which imports only node: builtins', () => {
    expect(imports('apps/server/src/healthcheck.ts')).toEqual(['./heartbeat.ts']);
    const own = imports('apps/server/src/heartbeat.ts');
    expect(own.length).toBeGreaterThan(0);
    for (const m of own) expect(m).toMatch(/^node:/);
  });

  it('the CI stack runs the watchdog without swap at its production limit', () => {
    const ci = parse(readFileSync(join(repoRoot, 'deploy/tests/e2e/compose.ci.yaml'), 'utf8'), {
      logLevel: 'silent',
    }) as {
      services: Record<string, Service>;
    };
    const limit = load('deploy/compose.yaml').doc.services.watchdog?.mem_limit;
    expect(limit).toBeDefined();
    expect(ci.services.watchdog?.memswap_limit).toBe(limit);
  });
});

describe('the ingestion priority budget', () => {
  it('gives the api and caddy at most 2.0 of the 4 vCPU', () => {
    const { doc } = load('deploy/compose.yaml');
    const api = doc.services.api?.cpus as number;
    const caddy = doc.services.caddy?.cpus as number;
    expect(api + caddy).toBeLessThanOrEqual(2);
  });
});

describe('the host scripts', () => {
  it('never docker kill a container: any signal marks it manually stopped, so unless-stopped skips it at boot (#155)', () => {
    const hits = readdirSync(join(repoRoot, 'deploy'), { recursive: true, encoding: 'utf8' })
      .filter((rel) => !rel.startsWith('tests/') && statSync(join(repoRoot, 'deploy', rel)).isFile())
      .flatMap((rel) =>
        readFileSync(join(repoRoot, 'deploy', rel), 'utf8')
          .split('\n')
          .filter((l) => !/^\s*#/.test(l) && /\b(docker|rws_compose)\b.*\bkill\b/.test(l))
          .map((l) => `${rel}: ${l.trim()}`),
      );
    expect(hits).toEqual([]);
  });
});
