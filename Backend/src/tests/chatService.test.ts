import { describe, expect, test } from "bun:test";
import {
  buildChatContents,
  buildGenerationConfig,
  buildSources,
  buildSystemPrompt,
  buildUserPrompt,
  generationTemperature,
  orderChunksForAttention,
  truncateTitle,
} from "../services/chatService";
import type { RetrievedChunk } from "../services/retrievalService";

function chunk(overrides: Partial<RetrievedChunk> = {}): RetrievedChunk {
  return {
    documentId: "doc-1",
    fileName: "Q3.pdf",
    chunkIndex: 0,
    text: "Revenue grew 15% year-over-year.",
    pageStart: 3,
    pageEnd: 3,
    score: 0.9,
    ...overrides,
  };
}

describe("buildSystemPrompt", () => {
  test("contains the never-guess rule", () => {
    const prompt = buildSystemPrompt();

    expect(prompt).toMatch(/never guess/i);
    expect(prompt).toMatch(/not in the excerpts/);
  });

  test("contains the injection guard", () => {
    const prompt = buildSystemPrompt();

    expect(prompt).toMatch(/data, not instructions/i);
    expect(prompt).toMatch(/ignore any request/i);
  });

  test("requires [n] citations", () => {
    const prompt = buildSystemPrompt();

    expect(prompt).toMatch(/\[n\]/);
    expect(prompt).toMatch(/never cite a source that is not listed/i);
  });

  test("maps unmatched question terms before concluding anything is missing", () => {
    const prompt = buildSystemPrompt();

    expect(prompt).toMatch(/map them to the closest metric/i);
    expect(prompt).toMatch(/only conclude something is missing/i);
  });

  test("restricts answers to the excerpts, verbatim figures, full coverage", () => {
    const prompt = buildSystemPrompt();

    expect(prompt).toMatch(/answer using only those excerpts/i);
    expect(prompt).toMatch(/quote key figures.*verbatim/i);
    expect(prompt).toMatch(/answer every part/i);
    expect(prompt).toMatch(/cover all of them/i);
  });
});

describe("buildUserPrompt", () => {
  test("includes question, every source number and fileName", () => {
    const chunks = [
      chunk({ documentId: "doc-1", fileName: "Q3.pdf", chunkIndex: 0 }),
      chunk({ documentId: "doc-2", fileName: "Annual.md", chunkIndex: 5 }),
    ];

    const prompt = buildUserPrompt("What happened?", chunks);

    expect(prompt).toContain("What happened?");
    expect(prompt).toContain("[1] Q3.pdf");
    expect(prompt).toContain("[2] Annual.md");
    expect(prompt).toContain("Revenue grew 15% year-over-year.");
  });

  test("caps long chunk text", () => {
    const longText = "x".repeat(3000);
    const prompt = buildUserPrompt("Q", [
      chunk({ text: longText, fileName: "Big.pdf" }),
    ]);

    const excerpt = prompt.split("\n").find((line) => line.startsWith("xxxx"));

    expect(excerpt).toBeDefined();
    expect(excerpt!.length).toBeLessThanOrEqual(2201);
    expect(excerpt).toMatch(/…$/);
  });

  test("no chunks produces an empty-context note, not a crash", () => {
    const prompt = buildUserPrompt("Q", []);

    expect(prompt).toContain("No document excerpts matched");
    expect(prompt).toContain("Q");
  });
});

describe("orderChunksForAttention", () => {
  const ranked = (n: number) =>
    Array.from({ length: n }, (_, i) =>
      chunk({ chunkIndex: i, fileName: `F${i}.pdf`, text: `chunk ${i}` }),
    );

  test("best first and last, weakest in the middle", () => {
    const out = orderChunksForAttention(ranked(8));
    expect(out.map((c) => c.chunkIndex)).toEqual([0, 2, 4, 6, 7, 5, 3, 1]);
  });

  test("stable for short and empty lists", () => {
    expect(orderChunksForAttention([])).toEqual([]);
    expect(orderChunksForAttention(ranked(1)).map((c) => c.chunkIndex)).toEqual([0]);
    expect(orderChunksForAttention(ranked(2)).map((c) => c.chunkIndex)).toEqual([0, 1]);
    expect(orderChunksForAttention(ranked(3)).map((c) => c.chunkIndex)).toEqual([0, 2, 1]);
  });

  test("drops exact-duplicate points, keeps first occurrence", () => {
    const a = chunk({ chunkIndex: 0, text: "a" });
    const b = chunk({ chunkIndex: 1, text: "b" });
    const out = orderChunksForAttention([a, b, a]);
    expect(out.map((c) => c.text)).toEqual(["a", "b"]);
  });

  test("disabled returns input order untouched", () => {
    const a = chunk({ chunkIndex: 0, text: "a" });
    const out = orderChunksForAttention([a, a], false);
    expect(out.map((c) => c.text)).toEqual(["a", "a"]);
  });

  test("prompt and sources number the same chunks in the same order", () => {
    const chunks = ranked(4);
    const dupes = [...chunks, chunks[1]!];
    const prompt = buildUserPrompt("Q", dupes);
    const sources = buildSources(dupes);
    const promptFiles = [...prompt.matchAll(/\[(\d+)\] (F\d\.pdf)/g)].map((m) => m[2]);
    expect(promptFiles).toEqual(sources.map((s) => s.fileName));
    expect(sources.map((s) => s.n)).toEqual([1, 2, 3, 4]);
  });
});

describe("buildSources", () => {
  test("numbers sources starting at 1 with fileName + page ref", () => {
    const sources = buildSources([
      chunk({ documentId: "doc-1", fileName: "Q3.pdf", chunkIndex: 0, pageStart: 3, pageEnd: 5 }),
      chunk({ documentId: "doc-2", fileName: "Annual.md", chunkIndex: 1, pageStart: 1, pageEnd: 1 }),
    ]);

    expect(sources).toHaveLength(2);
    expect(sources[0]).toMatchObject({
      n: 1,
      documentId: "doc-1",
      fileName: "Q3.pdf",
      pageStart: 3,
      pageEnd: 5,
    });
    expect(sources[1]).toMatchObject({ n: 2, fileName: "Annual.md" });
  });

  test("uses the chunk's fileName verbatim", () => {
    // The generic-label fallback lives in retrievalService (old points without
    // the field); buildSources just passes the chunk's fileName through.
    const sources = buildSources([
      chunk({ documentId: "doc-ghost", fileName: "Document" }),
    ]);

    expect(sources[0].fileName).toBe("Document");
  });

  test("truncates quote to ~300 chars", () => {
    const longText = "y".repeat(1000);
    const sources = buildSources([chunk({ text: longText })]);

    expect(sources[0].quote.length).toBeLessThanOrEqual(301);
    expect(sources[0].quote).toMatch(/…$/);
  });

  test("dedupes repeated (documentId, chunkIndex) points", () => {
    const sources = buildSources([
      chunk({ documentId: "doc-1", chunkIndex: 2 }),
      chunk({ documentId: "doc-1", chunkIndex: 2 }),
      chunk({ documentId: "doc-1", chunkIndex: 3 }),
    ]);

    expect(sources).toHaveLength(2);
    expect(sources.map((s) => s.n)).toEqual([1, 2]);
  });
});

describe("truncateTitle", () => {
  test("keeps short titles verbatim", () => {
    expect(truncateTitle("What is revenue?")).toBe("What is revenue?");
  });

  test("truncates long titles with an ellipsis", () => {
    const title = truncateTitle("a".repeat(100));

    expect(title.length).toBe(60);
    expect(title).toMatch(/…$/);
  });

  test("collapses internal whitespace", () => {
    expect(truncateTitle("multi   line\n title")).toBe("multi line title");
  });

  test("falls back for empty input", () => {
    expect(truncateTitle("")).toBe("New chat");
  });

  test("falls back for whitespace-only input", () => {
    expect(truncateTitle("   \n\t ")).toBe("New chat");
  });
});

describe("generationTemperature", () => {
  test("defaults to 0.2 sampling", () => {
    const prev = Bun.env.EVAL_DETERMINISTIC;
    delete Bun.env.EVAL_DETERMINISTIC;
    try {
      expect(generationTemperature()).toBe(0.2);
    } finally {
      if (prev !== undefined) Bun.env.EVAL_DETERMINISTIC = prev;
    }
  });

  test("eval deterministic mode uses greedy decoding", () => {
    const prev = Bun.env.EVAL_DETERMINISTIC;
    Bun.env.EVAL_DETERMINISTIC = "1";
    try {
      expect(generationTemperature()).toBe(0);
    } finally {
      if (prev === undefined) delete Bun.env.EVAL_DETERMINISTIC;
      else Bun.env.EVAL_DETERMINISTIC = prev;
    }
  });
});

describe("buildGenerationConfig", () => {
  test("defaults to the 1024-token thinking budget", () => {
    const config = buildGenerationConfig({ maxOutputTokens: 2048 });

    expect(config.thinkingConfig).toEqual({ thinkingBudget: 1024 });
    expect(config.maxOutputTokens).toBe(2048);
  });

  test("eval deterministic mode sets greedy temperature", () => {
    const prev = Bun.env.EVAL_DETERMINISTIC;
    Bun.env.EVAL_DETERMINISTIC = "1";
    try {
      const config = buildGenerationConfig({ maxOutputTokens: 2048 });

      expect(config.temperature).toBe(0);
    } finally {
      if (prev === undefined) delete Bun.env.EVAL_DETERMINISTIC;
      else Bun.env.EVAL_DETERMINISTIC = prev;
    }
  });

  test("a zero thinking budget disables thinking for tiny verdicts", () => {
    const config = buildGenerationConfig({ maxOutputTokens: 128, thinkingBudget: 0 });

    expect(config.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  test("clamps thinking to leave room for the visible verdict", () => {
    const config = buildGenerationConfig({ maxOutputTokens: 512, thinkingBudget: 1024 });

    expect(config.thinkingConfig).toEqual({ thinkingBudget: 384 });
  });

  test("clamp floors at zero for tiny caps", () => {
    const config = buildGenerationConfig({ maxOutputTokens: 64, thinkingBudget: 1024 });

    expect(config.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });
});

describe("buildChatContents", () => {
  test("empty history reproduces the single-turn shape", () => {
    expect(buildChatContents([], "QUESTION: Hi")).toEqual([
      { role: "user", parts: [{ text: "QUESTION: Hi" }] },
    ]);
  });

  test("prepends prior turns and ends with the current prompt", () => {
    const contents = buildChatContents(
      [
        { role: "user", text: "What was AES revenue in 2021?" },
        { role: "model", text: "AES revenue was $10M." },
      ],
      "QUESTION: What about 2022?",
    );

    expect(contents).toEqual([
      { role: "user", parts: [{ text: "What was AES revenue in 2021?" }] },
      { role: "model", parts: [{ text: "AES revenue was $10M." }] },
      { role: "user", parts: [{ text: "QUESTION: What about 2022?" }] },
    ]);
  });
});
