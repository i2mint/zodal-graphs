// @vitest-environment happy-dom
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { demoGraph } from './fixture.js';

const file = resolve(process.cwd(), 'dist/zodal-graph-svg.iife.js'); // vitest runs from the package root

// The one-file build is a product of `pnpm build`; the test runs where it exists (turbo builds before it tests).
describe.skipIf(!existsSync(file))('the one-file build', () => {
  it('is small: no schema library comes along with the layouts', () => {
    expect(readFileSync(file).length).toBeLessThan(40_000); // about 20 kB; a package under it that loses `sideEffects: false` brings Zod in, at 350 kB
  });

  it('runs as a plain script with no module system and draws a laid-out graph, the layouts inside', () => {
    const source = readFileSync(file, 'utf8');
    expect(source).not.toMatch(/\brequire\(|\bimport\s*\(|^import\s/m); // nothing left to resolve
    // a plain script, as a <script> tag runs it: it defines the global and needs nothing else
    const api = new Function(`${source}\n;return ZodalGraphSvg;`)() as Record<string, unknown>;
    expect(Object.keys(api)).toEqual(expect.arrayContaining(['createSvgGraph', 'layout', 'buildScene', 'svgCapabilities']));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const view = (api.createSvgGraph as typeof import('../src/index.js').createSvgGraph)(host, demoGraph());
    expect(view.element.querySelectorAll('circle')).toHaveLength(4);
    const ys = view.scene.nodes.map((n) => n.y);
    expect(new Set(ys).size).toBeGreaterThan(1); // the layered layout ran, in the bundle
    view.destroy();
  });
});
