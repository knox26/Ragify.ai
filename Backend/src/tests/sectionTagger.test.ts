import { describe, expect, test } from "bun:test";
import {
  enrichChunkTags,
  llmTagSection,
} from "../services/sectionTagger";
import type { Chunk } from "../services/chunking/types";

function chunk(overrides: Partial<Chunk> = {}): Chunk {
  return {
    chunkIndex: 0,
    kind: "prose",
    text: "Some section text about quarterly performance.",
    startOffset: 0,
    endOffset: 10,
    pageStart: 1,
    pageEnd: 1,
    sectionPath: ["Highlights"],
    parentId: null,
    parentText: "",
    statementType: "other",
    consolidationScope: "unspecified",
    ...overrides,
  };
}

describe("enrichChunkTags scope backfill", () => {
  // The retag half is pinned to a no-op tagger: these tests cover the
  // sync scope rule only and must never touch the network.
  const noTag = { tagSection: async () => null as never };

  test("unspecified chunks inherit a detected document scope", async () => {
    const out = await enrichChunkTags(
      [chunk({ consolidationScope: "unspecified" })],
      "Consolidated highlights for the fiscal year.",
      noTag,
    );

    expect(out[0]!.consolidationScope).toBe("consolidated");
  });

  test("specified scopes are never overwritten", async () => {
    const out = await enrichChunkTags(
      [chunk({ consolidationScope: "parent_company" })],
      "Consolidated highlights for the fiscal year.",
      noTag,
    );

    expect(out[0]!.consolidationScope).toBe("parent_company");
  });

  test("no scope markers leaves scopes unchanged", async () => {
    const out = await enrichChunkTags(
      [chunk({ consolidationScope: "unspecified" })],
      "Quarterly highlights for the fiscal year.",
      noTag,
    );

    expect(out[0]!.consolidationScope).toBe("unspecified");
  });
});

describe("enrichChunkTags section retag", () => {
  test("applies the tagger result to every chunk in an untagged section", async () => {
    let seen: { title: string; sample: string } | null = null;
    const out = await enrichChunkTags(
      [
        chunk({ chunkIndex: 0, text: "Revenue was 10." }),
        chunk({ chunkIndex: 1, text: "Expenses were 4." }),
      ],
      "Quarterly highlights.",
      {
        tagSection: async (input) => {
          seen = input;
          return "income_statement";
        },
      },
    );

    expect(out.map((c) => c.statementType)).toEqual([
      "income_statement",
      "income_statement",
    ]);
    expect(seen!.title).toBe("Highlights");
    expect(seen!.sample).toContain("Revenue was 10.");
  });

  test("keeps other when the tagger abstains", async () => {
    const out = await enrichChunkTags([chunk()], "Quarterly highlights.", {
      tagSection: async () => null,
    });

    expect(out[0]!.statementType).toBe("other");
  });

  test("never calls the tagger for already-tagged sections", async () => {
    let calls = 0;
    const out = await enrichChunkTags(
      [chunk({ statementType: "balance_sheet", sectionPath: ["Balance Sheets"] })],
      "Quarterly highlights.",
      {
        tagSection: async () => {
          calls++;
          return "income_statement";
        },
      },
    );

    expect(calls).toBe(0);
    expect(out[0]!.statementType).toBe("balance_sheet");
  });

  test("caps tagger calls per document", async () => {
    let calls = 0;
    const chunks = ["A", "B", "C"].map(
      (title, i) => chunk({ chunkIndex: i, sectionPath: [title] }),
    );
    await enrichChunkTags(chunks, "Quarterly highlights.", {
      maxSections: 2,
      tagSection: async () => {
        calls++;
        return "notes";
      },
    });

    expect(calls).toBe(2);
  });

  test("empty input returns empty without calling the tagger", async () => {
    let calls = 0;
    const out = await enrichChunkTags([], "Quarterly highlights.", {
      tagSection: async () => {
        calls++;
        return "notes";
      },
    });

    expect(out).toEqual([]);
    expect(calls).toBe(0);
  });
});

describe("llmTagSection", () => {
  test("parses a clean JSON verdict", async () => {
    const tag = await llmTagSection(
      { title: "Highlights", sample: "Revenue was 10." },
      { generateText: async () => '{"statementType": "income_statement"}' },
    );

    expect(tag).toBe("income_statement");
  });

  test("accepts paper section types", async () => {
    const tag = await llmTagSection(
      { title: "Methods", sample: "We train a classifier." },
      { generateText: async () => '{"statementType": "methods"}' },
    );

    expect(tag).toBe("methods");
  });

  test("rejects unknown types and malformed replies", async () => {
    expect(
      await llmTagSection(
        { title: "X", sample: "Y" },
        { generateText: async () => '{"statementType": "press_release"}' },
      ),
    ).toBe(null);
    expect(
      await llmTagSection(
        { title: "X", sample: "Y" },
        { generateText: async () => "income_statement" },
      ),
    ).toBe(null);
  });

  test("returns null when generation throws", async () => {
    const tag = await llmTagSection(
      { title: "X", sample: "Y" },
      {
        generateText: async () => {
          throw new Error("LLM down");
        },
      },
    );

    expect(tag).toBe(null);
  });
});
