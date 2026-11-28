import { describe, expect, test, spyOn } from "bun:test";
import { qdrantClient } from "../db/qdrantClient";
import { ensurePayloadIndexes } from "../services/qdrantCollectionService";

describe("ensurePayloadIndexes", () => {
  test("creates an index per filtered field with the matching schema", async () => {
    const calls: Array<{ field_name: string; field_schema: unknown }> = [];
    const spy = spyOn(qdrantClient, "createPayloadIndex").mockImplementation(
      (async (_collection: string, params: { field_name: string; field_schema: unknown }) => {
        calls.push(params);
        return {};
      }) as never,
    );

    try {
      await ensurePayloadIndexes();
    } finally {
      spy.mockRestore();
    }

    const byField = Object.fromEntries(
      calls.map((call) => [call.field_name, call.field_schema]),
    );

    expect(byField).toEqual({
      userId: "keyword",
      documentId: "keyword",
      chunkIndex: "integer",
      statementType: "keyword",
      consolidationScope: "keyword",
    });
  });
});
