import { describe, expect, test } from "bun:test";
import {
  STATEMENT_RETAINED,
  buildHybridQuery,
  buildRetrievalFilter,
  retainedForStatement,
  toRetrievedChunk,
} from "../services/retrievalService";
import { SPARSE_VECTOR_NAME, bm25Document } from "../services/sparseVectorService";

describe("buildRetrievalFilter", () => {
  test("global chat includes userId only", () => {
    const filter = buildRetrievalFilter("user-1");

    expect(filter).toEqual({
      must: [{ key: "userId", match: { value: "user-1" } }],
    });
  });

  test("document-scoped includes userId + documentId", () => {
    const filter = buildRetrievalFilter("user-1", "doc-1");

    expect(filter).toEqual({
      must: [
        { key: "userId", match: { value: "user-1" } },
        { key: "documentId", match: { value: "doc-1" } },
      ],
    });
  });

  test("null documentId behaves like global chat", () => {
    expect(buildRetrievalFilter("user-1", null)).toEqual({
      must: [{ key: "userId", match: { value: "user-1" } }],
    });
  });

  test("userId condition always comes first", () => {
    const filter = buildRetrievalFilter("user-1", "doc-1");

    expect(filter.must[0]).toEqual({
      key: "userId",
      match: { value: "user-1" },
    });
  });

  test("userId is required — documentId alone is never emitted", () => {
    const filter = buildRetrievalFilter("user-1", "doc-1");

    const userIdConditions = filter.must.filter(
      (condition) => "key" in condition && condition.key === "userId",
    );

    expect(userIdConditions).toHaveLength(1);
  });

  test("statement hint adds an inclusive should-clause, userId still first", () => {
    const filter = buildRetrievalFilter("user-1", "doc-1", {
      statementType: "income_statement",
      scope: null,
    });

    expect(filter).toEqual({
      must: [
        { key: "userId", match: { value: "user-1" } },
        { key: "documentId", match: { value: "doc-1" } },
        {
          should: [
            { key: "statementType", match: { value: "income_statement" } },
            { key: "statementType", match: { value: "notes" } },
            { key: "statementType", match: { value: "mdna" } },
            { key: "statementType", match: { value: "other" } },
            { is_empty: { key: "statementType" } },
          ],
        },
      ],
    });
  });

  test("should-clause retains notes, mdna and other for finance targets", () => {
    const filter = buildRetrievalFilter("user-1", null, {
      statementType: "balance_sheet",
      scope: null,
    });
    const clause = filter.must[1] as {
      should: Array<
        | { key: string; match: { value: string } }
        | { is_empty: { key: string } }
      >;
    };

    const matched = clause.should.filter((c) => "match" in c);
    expect(matched.map((c) => c.match.value).sort()).toEqual([
      "balance_sheet",
      "mdna",
      "notes",
      "other",
    ]);
  });

  test("paper target retains only the fallback bucket", () => {
    const filter = buildRetrievalFilter("user-1", null, {
      statementType: "methods",
      scope: null,
    });
    const clause = filter.must[1] as {
      should: Array<
        | { key: string; match: { value: string } }
        | { is_empty: { key: string } }
      >;
    };

    const matched = clause.should.filter((c) => "match" in c);
    expect(matched.map((c) => c.match.value).sort()).toEqual([
      "methods",
      "other",
    ]);
  });

  test("scope hint adds target plus unspecified", () => {
    const filter = buildRetrievalFilter("user-1", null, {
      statementType: null,
      scope: "consolidated",
    });

    expect(filter).toEqual({
      must: [
        { key: "userId", match: { value: "user-1" } },
        {
          should: [
            { key: "consolidationScope", match: { value: "consolidated" } },
            { key: "consolidationScope", match: { value: "unspecified" } },
            { is_empty: { key: "consolidationScope" } },
          ],
        },
      ],
    });
  });

  test("should-clauses keep untagged points via is_empty", () => {
    const filter = buildRetrievalFilter("user-1", null, {
      statementType: "income_statement",
      scope: "consolidated",
    });

    expect(filter.must[1]).toEqual({
      should: expect.arrayContaining([{ is_empty: { key: "statementType" } }]),
    });
    expect(filter.must[2]).toEqual({
      should: expect.arrayContaining([
        { is_empty: { key: "consolidationScope" } },
      ]),
    });
  });

  test("null hints behave like no metadata", () => {
    expect(
      buildRetrievalFilter("user-1", "doc-1", {
        statementType: null,
        scope: null,
      }),
    ).toEqual({
      must: [
        { key: "userId", match: { value: "user-1" } },
        { key: "documentId", match: { value: "doc-1" } },
      ],
    });
  });
});

describe("toRetrievedChunk", () => {
  const validPayload = {
    documentId: "doc-1",
    userId: "user-1",
    fileName: "synthetic-resume.docx",
    chunkIndex: 2,
    text: "Jordan Ashworth, BS Computer Science",
    pageStart: 1,
    pageEnd: 1,
  };

  test("reads fileName from the payload", () => {
    const chunk = toRetrievedChunk({ payload: validPayload, score: 0.93 }, "user-1");

    expect(chunk).toEqual({
      documentId: "doc-1",
      fileName: "synthetic-resume.docx",
      chunkIndex: 2,
      text: "Jordan Ashworth, BS Computer Science",
      pageStart: 1,
      pageEnd: 1,
      score: 0.93,
    });
  });

  test("falls back to generic label when fileName is missing (old points)", () => {
    const { fileName: _fileName, ...legacyPayload } = validPayload;

    const chunk = toRetrievedChunk({ payload: legacyPayload }, "user-1");

    expect(chunk?.fileName).toBe("Document");
  });

  test("returns null for a null payload", () => {
    expect(toRetrievedChunk({ payload: null }, "user-1")).toBeNull();
  });

  test("returns null when the payload userId does not match", () => {
    expect(toRetrievedChunk({ payload: validPayload }, "user-2")).toBeNull();
  });

  test("returns null for a payload missing required fields", () => {
    expect(
      toRetrievedChunk({ payload: { documentId: "doc-1", text: "hi" } }, "user-1"),
    ).toBeNull();
  });

  test("returns null for an empty text", () => {
    expect(
      toRetrievedChunk(
        { payload: { ...validPayload, text: "   " } },
        "user-1",
      ),
    ).toBeNull();
  });

  test("defaults a missing score to 0", () => {
    const chunk = toRetrievedChunk({ payload: validPayload }, "user-1");

    expect(chunk?.score).toBe(0);
  });

  test("carries statementType through when present", () => {
    const chunk = toRetrievedChunk(
      { payload: { ...validPayload, statementType: "income_statement" } },
      "user-1",
    );

    expect(chunk?.statementType).toBe("income_statement");
  });

  test("leaves statementType absent on untagged points", () => {
    const chunk = toRetrievedChunk({ payload: validPayload }, "user-1");

    expect(chunk?.statementType).toBeUndefined();
  });

  test("carries consolidationScope through when present", () => {
    const chunk = toRetrievedChunk(
      { payload: { ...validPayload, consolidationScope: "parent_company" } },
      "user-1",
    );

    expect(chunk?.consolidationScope).toBe("parent_company");
  });

  test("leaves consolidationScope absent on untagged points", () => {
    const chunk = toRetrievedChunk({ payload: validPayload }, "user-1");

    expect(chunk?.consolidationScope).toBeUndefined();
  });
});

describe("buildHybridQuery", () => {
  const filter = buildRetrievalFilter("user-1");
  const vector = [0.1, 0.2, 0.3];
  const sparse = bm25Document("query text");

  test("runs dense + sparse prefetches and fuses with rrf", () => {
    const query = buildHybridQuery({ vector, sparse, filter, topK: 8 });

    expect(query.prefetch).toHaveLength(2);
    expect(query.prefetch[0]).toEqual({
      query: vector,
      limit: 24,
      filter,
    });
    expect(query.prefetch[1]).toEqual({
      query: sparse,
      limit: 24,
      filter,
      using: SPARSE_VECTOR_NAME,
    });
    expect(query.query).toEqual({ fusion: "rrf" });
    expect(query.limit).toBe(8);
    expect(query.with_payload).toBe(true);
  });

  test("prefetch limits scale 3x and overall limit is the requested topK", () => {
    const query = buildHybridQuery({ vector, sparse, filter, topK: 5 });

    expect(query.prefetch[0].limit).toBe(15);
    expect(query.prefetch[1].limit).toBe(15);
    expect(query.limit).toBe(5);
  });

  test("carries the tenancy filter on both prefetches and the fusion", () => {
    const query = buildHybridQuery({ vector, sparse, filter, topK: 3 });

    expect(query.filter).toBe(filter);
    expect(query.prefetch[0].filter).toBe(filter);
    expect(query.prefetch[1].filter).toBe(filter);
  });
});

describe("retainedForStatement", () => {
  test("paper sections keep only the fallback bucket", () => {
    for (const target of ["abstract", "methods", "results", "conclusion"]) {
      expect(retainedForStatement(target)).toEqual(["other"]);
    }
  });

  test("finance statements keep the cross-cutting sections", () => {
    expect(retainedForStatement("income_statement")).toBe(STATEMENT_RETAINED);
    expect(retainedForStatement("other")).toBe(STATEMENT_RETAINED);
  });

  test("null target keeps the finance default", () => {
    expect(retainedForStatement(null)).toBe(STATEMENT_RETAINED);
  });
});
