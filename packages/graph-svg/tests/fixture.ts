import type { CanonicalGraph, GraphEdge, GraphNode } from '@zodal/graph-core';

/** A small invented graph: three kinds of node in two groups, one dangling edge. */
export function demoGraph(): CanonicalGraph {
  const node = (id: string, type: string, name: string): GraphNode => ({ id, kind: 'entity', type, data: { name } }) as unknown as GraphNode;
  const edge = (id: string, source: string, target: string): GraphEdge => ({ id, source, target }) as unknown as GraphEdge;
  return {
    directed: true,
    multigraph: false,
    graph: {},
    nodes: [node('a', 'person', 'Ada'), node('b', 'person', 'Bo'), node('c', 'place', 'Cairo'), node('d', 'thing', 'Drum')],
    edges: [edge('e1', 'a', 'b'), edge('e2', 'b', 'c'), edge('e3', 'a', 'd'), edge('dangling', 'a', 'nowhere')],
  };
}

/** A graph of the given nodes (an id, or an id and whatever else a record has) and edges. */
export function graphOf(nodes: readonly (string | ({ id: string } & Record<string, unknown>))[], edges: readonly [string, string][] = []): CanonicalGraph {
  return {
    directed: true,
    multigraph: true,
    graph: {},
    nodes: nodes.map((n) => ({ kind: 'entity', data: {}, ...(typeof n === 'string' ? { id: n } : n) })),
    edges: edges.map(([source, target], i) => ({ id: `e${i}`, source, target })),
  } as unknown as CanonicalGraph;
}
