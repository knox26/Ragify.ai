import { describe, expect, test, spyOn } from "bun:test";
import * as chatService from "../services/chatService";
import { type RetrievedChunk } from "../services/retrievalService";
import {
  GAP_CHECK_CHARS,
  GAP_SYSTEM,
  detectGaps,
  parseGapResponse,
} from "../services/gapFillService";

describe("parseGapResponse", () => {
  test("complete response yields no follow-up queries", () => {
    expect(parseGapResponse('{"complete": true}')).toEqual([]);
  });

  test("missing response yields trimmed, deduped queries", () => {
    expect(
      parseGapResponse(
        '{"complete": false, "missing": ["total assets FY2021", " total assets FY2022 "]}',
      ),
    ).toEqual(["total assets FY2021", "total assets FY2022"]);
  });

  test("strips code fences", () => {
    expect(
      parseGapResponse('```json\n{"complete": false, "missing": ["cost of goods sold"]}\n```'),
    ).toEqual(["cost of goods sold"]);
  });

  test("caps at three queries", () => {
    expect(
      parseGapResponse(
        '{"complete": false, "missing": ["a", "b", "c", "d"]}',
      ),
    ).toEqual(["a", "b", "c"]);
  });

  test("drops non-string entries", () => {
    expect(
      parseGapResponse('{"complete": false, "missing": ["x", 3, null, "y"]}'),
    ).toEqual(["x", "y"]);
  });

  test("malformed input falls back to no gaps", () => {
    expect(parseGapResponse("not json at all")).toEqual([]);
    expect(parseGapResponse('{"missing": ["x"]}')).toEqual([]);
  });
});

describe("gap check contract", () => {
  test("checker sees past the lead paragraph", () => {
    expect(GAP_CHECK_CHARS).toBeGreaterThanOrEqual(2000);
  });

  test("figure-without-concept counts as missing", () => {
    expect(GAP_SYSTEM).toMatch(/defining concept still counts as missing/i);
    expect(GAP_SYSTEM).toMatch(/definitional query/i);
  });
});

describe("detectGaps (via mocked generateText)", () => {
  test("disables thinking for the short gap verdict", async () => {
    const spy = spyOn(chatService, "generateText").mockResolvedValue('{"complete": true}');

    try {
      const chunks = [
        { text: "Revenue was $10M.", fileName: "f.pdf", pageStart: 1, pageEnd: 1 },
      ] as RetrievedChunk[];
      await detectGaps("What was revenue?", chunks);

      expect(spy.mock.calls[0][0]).toMatchObject({ thinkingBudget: 0 });
    } finally {
      spy.mockRestore();
    }
  });
});
