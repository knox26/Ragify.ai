import { describe, expect, test } from "bun:test";
import {
  BM25_MODEL,
  BM25_OPTIONS,
  SPARSE_VECTOR_NAME,
  bm25Document,
} from "../services/sparseVectorService";

describe("bm25Document", () => {
  test("builds the server-inference document both sides share", () => {
    expect(bm25Document("Verizon revenue")).toEqual({
      text: "Verizon revenue",
      model: "qdrant/bm25",
      options: BM25_OPTIONS,
    });
  });

  test("model and slot names match the collection config", () => {
    expect(BM25_MODEL).toBe("qdrant/bm25");
    expect(SPARSE_VECTOR_NAME).toBe("bm25");
  });

  test("avg_len tracks the measured mean chunk length", () => {
    expect(BM25_OPTIONS.avg_len).toBe(68);
    expect(BM25_OPTIONS.min_token_len).toBe(2);
  });
});
