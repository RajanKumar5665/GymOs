/**
 * Rule 4: every route must carry exactly one auth guard (requireStaff / requireMember / requireIdentity /
 * requireVendor / requireKiosk / publicRoute). Staff routes must also declare a permission.
 * This walks the real Express router so a forgotten guard fails CI.
 */
import { describe, expect, it } from 'vitest';
import { buildApiRouter } from '../src/app';
import { GUARD } from '../src/middleware/auth';

interface Layer {
  name: string;
  handle: ((...a: unknown[]) => unknown) & { [GUARD]?: string; stack?: Layer[] };
  route?: { path: string; methods: Record<string, boolean>; stack: Layer[] };
  matchers?: unknown;
  regexp?: RegExp;
}

function collect(
  stack: Layer[],
  inherited: string[],
  prefix: string,
  out: { route: string; guards: string[]; handlers: string[] }[],
) {
  const guards = [...inherited];
  for (const layer of stack) {
    if (layer.route) {
      const own = layer.route.stack.map((l) => l.handle[GUARD]).filter((g): g is string => !!g);
      const methods = Object.keys(layer.route.methods).join(',').toUpperCase();
      out.push({
        route: `${methods} ${prefix}${layer.route.path}`,
        guards: [...guards, ...own],
        handlers: layer.route.stack.map((l) => l.handle.name),
      });
    } else if (layer.handle.stack) {
      collect(layer.handle.stack, guards, prefix + '/…', out);
    } else if (layer.handle[GUARD]) {
      guards.push(layer.handle[GUARD]!); // router.use(requireStaff, …)
    }
  }
}

describe('route guards', () => {
  const routes: { route: string; guards: string[]; handlers: string[] }[] = [];
  collect((buildApiRouter() as unknown as { stack: Layer[] }).stack, [], '', routes);

  it('finds the API routes', () => {
    expect(routes.length).toBeGreaterThan(50);
  });

  it('every route has exactly one auth guard', () => {
    const bad = routes.filter((r) => r.guards.length !== 1).map((r) => `${r.route} → [${r.guards.join(', ')}]`);
    expect(bad).toEqual([]);
  });
});

describe('routers mounted on shared prefixes', () => {
  it('do not use router-level module gates (they would leak onto sibling routers)', async () => {
    const { readFileSync } = await import('node:fs');
    const app = readFileSync('src/app.ts', 'utf8');
    const shared = [...app.matchAll(/staff\.use\((\w+)\)/g)].map((m) => m[1]!);
    expect(shared.length).toBeGreaterThan(3);
    const offenders: string[] = [];
    for (const name of shared) {
      const importLine = app
        .split('\n')
        .find((l) => l.includes(`{ ${name}`) || l.includes(` ${name} }`) || l.includes(`, ${name}`));
      const file = importLine?.match(/from '\.\/(.+?)'/)?.[1];
      if (!file) throw new Error(`import for ${name} not found`);
      const src = readFileSync(`src/${file}.ts`, 'utf8');
      if (src.includes(`${name}.use(`)) offenders.push(name);
    }
    expect(offenders).toEqual([]);
  });
});
