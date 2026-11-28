import { describe, expect, test } from "bun:test";
import { mapFailureReason, taggedIngestError } from "../utils/ingestFailure";

describe("mapFailureReason", () => {
  test("explicit parser tags win in every stage", () => {
    for (const stage of ["parse", "embed", "process"] as const) {
      expect(
        mapFailureReason(stage, taggedIngestError("PASSWORD_PROTECTED", "x")),
      ).toBe("PASSWORD_PROTECTED");
      expect(
        mapFailureReason(stage, taggedIngestError("OCR_REQUIRED", "x")),
      ).toBe("OCR_REQUIRED");
      expect(
        mapFailureReason(stage, taggedIngestError("CORRUPTED_FILE", "x")),
      ).toBe("CORRUPTED_FILE");
    }
  });

  test("untagged parse-stage errors are corruption", () => {
    expect(mapFailureReason("parse", new Error("PDF parsing failed"))).toBe(
      "CORRUPTED_FILE",
    );
    expect(mapFailureReason("parse", "string failure")).toBe("CORRUPTED_FILE");
  });

  test("untagged embed-stage errors are embedding failures", () => {
    expect(mapFailureReason("embed", new Error("429 RESOURCE_EXHAUSTED"))).toBe(
      "EMBEDDING_FAILED",
    );
  });

  test("everything else is a generic processing failure", () => {
    expect(mapFailureReason("process", new Error("Qdrant down"))).toBe(
      "PROCESSING_FAILED",
    );
    expect(mapFailureReason("process", null)).toBe("PROCESSING_FAILED");
  });

  test("unknown codes fall back to the stage default", () => {
    const err = Object.assign(new Error("weird"), { code: "NOPE" });
    expect(mapFailureReason("embed", err)).toBe("EMBEDDING_FAILED");
  });
});

describe("taggedIngestError", () => {
  test("carries code and cause", () => {
    const cause = new Error("No password given");
    const err = taggedIngestError(
      "PASSWORD_PROTECTED",
      "PDF is password protected",
      cause,
    ) as Error & { code: string };
    expect(err.code).toBe("PASSWORD_PROTECTED");
    expect(err.cause).toBe(cause);
  });
});
