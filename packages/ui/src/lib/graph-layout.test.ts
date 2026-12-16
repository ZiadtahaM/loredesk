import { describe, expect, it } from "vitest";
import {
  buildExploreGraph,
  buildLocalGraph,
  computeEdgeSize,
  computeNodeSize,
  folderColor,
} from "./graph-layout.js";
import type { GraphOutput } from "./types.js";

describe("graph-layout", () => {
  it("maps folders deterministically to colors, salience to node size, and weight to edge width", () => {
    expect(folderColor("company")).toBe(folderColor("company"));
    expect(folderColor("")).toBe("#64748b");

    expect(computeNodeSize(0.9, 1)).toBeGreaterThan(computeNodeSize(0.1, 1));
    expect(computeNodeSize(0.5, 10)).toBeGreaterThan(computeNodeSize(0.5, 0));
    expect(computeNodeSize(0.5, 1, { isCenter: true })).toBeGreaterThan(computeNodeSize(0.5, 1));

    expect(computeEdgeSize(1.0)).toBeGreaterThan(computeEdgeSize(0.5));
    expect(computeEdgeSize(0.5)).toBeGreaterThan(computeEdgeSize(0.1));
  });

  it("builds a radial local graph centered at (0, 0) with orphan shapes and edge weights", () => {
    const data: GraphOutput = {
      nodes: [
        {
          id: "company/pricing",
          title: "Pricing",
          type: "Policy",
          folder: "company",
          status: "published",
          salience: 0.8,
          reads: 12,
          degree: 2,
          orphan: false,
        },
        {
          id: "customers/acme",
          title: "ACME",
          type: "Customer",
          folder: "customers",
          status: "published",
          salience: 0.5,
          reads: 2,
          degree: 1,
          orphan: false,
        },
        {
          id: "projects/q1",
          title: "Q1",
          type: "Project",
          folder: "projects",
          status: "published",
          salience: 0.4,
          reads: 0,
          degree: 1,
          orphan: false,
        },
      ],
      edges: [
        { source: "company/pricing", target: "customers/acme", weight: 0.9, kind: "references" },
        { source: "customers/acme", target: "projects/q1", weight: 0.3 },
      ],
      truncated: false,
      total_nodes: 3,
      folders: ["company", "customers", "projects"],
      types: ["Customer", "Policy", "Project"],
    };

    const g = buildLocalGraph(data, "company/pricing");
    expect(g.order).toBe(3);
    expect(g.size).toBe(2);
    expect(g.getNodeAttribute("company/pricing", "x")).toBe(0);
    expect(g.getNodeAttribute("company/pricing", "y")).toBe(0);
    expect(g.getNodeAttribute("company/pricing", "shape")).toBe("circle");
    expect(g.getNodeAttribute("customers/acme", "x")).not.toBe(0);
    expect(g.getEdgeAttribute("company/pricing", "customers/acme", "size")).toBeGreaterThan(
      g.getEdgeAttribute("customers/acme", "projects/q1", "size"),
    );
  });

  it("builds a 5,000-node Explore graph quickly with dashed-ring orphans and stable replay positions", () => {
    const folders = ["company", "customers", "products", "processes", "decisions"];
    const nodes = Array.from({ length: 5000 }, (_, i) => {
      const folder = folders[i % folders.length] ?? "company";
      const orphan = i >= 4500;
      return {
        id: `${folder}/n-${i}`,
        title: `Node ${i}`,
        type: "Concept",
        folder,
        status: "published" as const,
        salience: (i % 10) / 10,
        reads: i % 20,
        degree: orphan ? 0 : 2,
        orphan,
      };
    });
    const edges = Array.from({ length: 4499 }, (_, idx) => {
      const i = idx + 1;
      const target = Math.floor(i / 2);
      return {
        source: `${folders[i % folders.length]}/n-${i}`,
        target: `${folders[target % folders.length]}/n-${target}`,
        weight: 0.2 + (i % 8) * 0.1,
      };
    });

    const fullData: GraphOutput = {
      nodes,
      edges,
      truncated: false,
      total_nodes: 5000,
      folders,
      types: ["Concept"],
    };

    const t0 = performance.now();
    const fullGraph = buildExploreGraph(fullData, { stableFolders: folders });
    const elapsed = performance.now() - t0;

    expect(fullGraph.order).toBe(5000);
    expect(fullGraph.size).toBe(4499);
    expect(elapsed).toBeLessThan(1000);
    expect(fullGraph.getNodeAttribute("company/n-0", "shape")).toBe("circle");
    expect(fullGraph.getNodeAttribute("company/n-4500", "shape")).toBe("orphan");

    // Hide orphans removes the 500 orphan nodes
    const noOrphans = buildExploreGraph(fullData, { hideOrphans: true, stableFolders: folders });
    expect(noOrphans.order).toBe(4500);

    // Earlier as_of snapshot with stableFolders keeps identical coordinates for existing nodes
    const earlierData: GraphOutput = {
      nodes: nodes.slice(0, 50),
      edges: edges.slice(0, 49),
      truncated: false,
      total_nodes: 5000,
      folders,
      types: ["Concept"],
    };
    const earlierGraph = buildExploreGraph(earlierData, { stableFolders: folders });
    expect(earlierGraph.getNodeAttribute("company/n-0", "x")).toBe(
      fullGraph.getNodeAttribute("company/n-0", "x"),
    );
    expect(earlierGraph.getNodeAttribute("company/n-0", "y")).toBe(
      fullGraph.getNodeAttribute("company/n-0", "y"),
    );
  });
});
