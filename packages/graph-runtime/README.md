# @zodal/graph-runtime

> The in-browser **dataflow execution engine** for zodal-graphs func graphs — run, step, and
> incrementally recompute a computation graph.

Executes a func graph in topological order over a value scope, driven by a `FuncRefResolver` that
maps each node's `funcRef` to a runnable callable. The runtime does **not** branch on `funcRef.lang`
— the resolver is the single dispatch point (pure-TS returns a JS function; Python-backed bridges to
Pyodide/WASM or a backend). This realizes the project's "full in-browser execution is a first-class
goal" decision.

## Install

```bash
pnpm add @zodal/graph-runtime
```

`@zodal/graph-core` comes transitively.

## Use

```ts
import { edgeId, nodeId, type CanonicalGraph, type FuncRefResolver } from '@zodal/graph-core';
import { run, runSteps, recompute } from '@zodal/graph-runtime';

// Two nodes that add one, the second to what the first gives.
const graph: CanonicalGraph = {
  directed: true,
  multigraph: false,
  graph: {},
  nodes: [
    { id: nodeId('a'), kind: 'func', funcRef: { ref: 'inc', lang: 'ts' }, ports: [{ port: 'x', direction: 'in' }, { port: 'out', direction: 'out' }] },
    { id: nodeId('b'), kind: 'func', funcRef: { ref: 'inc', lang: 'ts' }, ports: [{ port: 'x', direction: 'in' }, { port: 'out', direction: 'out' }] },
  ],
  edges: [{ id: edgeId('e1'), source: nodeId('a'), sourcePort: 'out', target: nodeId('b'), targetPort: 'x' }],
};

// A resolver maps each node's funcRef to a callable. The callable receives one object of inputs
// keyed by parameter name and returns the value (one out-port) or { [outPort]: value } (several).
const functions: Record<string, (inputs: any) => unknown> = { inc: ({ x }) => x + 1 };
const resolver: FuncRefResolver = (fr) => functions[fr.ref]!;

const result = await run(graph, { resolver, inputs: { a: { x: 5 } }, onValue: (e) => console.log(e) });
console.log(result.scope); // nodeId → { outPort → value }: { a: { out: 6 }, b: { out: 7 } }

for await (const step of runSteps(graph, { resolver, inputs: { a: { x: 5 } } })) {
  console.log(step); // { node, outputs, index }: watch values flow, step through the execution
}

// Re-run ONLY the nodes downstream of a change, from the whole result of the run before:
const next = await recompute(graph, { resolver, inputs: { a: { x: 20 } } }, result, ['a']);
console.log(next.recomputed); // the nodes that ran again (the changed ones and their descendants): ['a', 'b']
```

Seed input ports with no incoming edge via `inputs: { nodeId: { inPort: value } }`. `var` nodes pass
their single input through (seed key = its in-port name, or `value` if it has none). `entity` /
funcRef-less nodes are skipped.

**It fails loudly, never silently corrupts:** a cyclic graph, fan-in (two edges into one in-port), a
var node with multiple incoming edges, an edge that omits `sourcePort` from a multi-out-port source,
a multi-out callable returning a non-object, and an unbound `required` input all throw with a
descriptive error.

## Scope (this checkpoint)

**Built + tested:** `buildExecutionPlan` (topo + bindings + eager ambiguity rejection), `run`,
`runSteps` (step / watch-values), `recompute` (incremental downstream re-execution that preserves a
re-run node's own seeds), value events, multi-output distribution, var pass-through, and the
fail-loud validations above. **Known limitation:** the object calling convention assumes
keyword-compatible parameters — Python positional-only / `*args` / `**kwargs` kinds (`PortKind`) are
not yet expressible. **Deferred:** provenance capture, cost estimation/gating, human-in-the-loop
approval, positional/var-positional argument binding, and the concrete Python resolver
implementations (Pyodide / backend-delegating).

## Status

Pre-1.0, under active development. Part of the zodal-graphs monorepo.
