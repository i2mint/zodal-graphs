import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: ['src/index.ts', 'src/headless.ts'],
    format: ['cjs', 'esm'],
    dts: true,
    clean: true,
    sourcemap: true,
  },
  {
    // One self-contained file for a page with no build step: the renderer and the layouts inside, the global `ZodalGraphSvg`.
    entry: { 'zodal-graph-svg.iife': 'src/iife.ts' },
    format: ['iife'],
    globalName: 'ZodalGraphSvg',
    noExternal: [/^@zodal\//],
    minify: true,
    platform: 'browser',
    clean: false,
    outExtension: () => ({ js: '.js' }),
  },
]);
