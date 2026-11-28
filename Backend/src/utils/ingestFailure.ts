import type { DocumentFailureReason } from "@prisma/client";

/** Pipeline stage active when an ingest error was thrown. */
export type IngestStage = "parse" | "embed" | "process";

export type IngestErrorCode =
  | "PASSWORD_PROTECTED"
  | "CORRUPTED_FILE"
  | "OCR_REQUIRED";

/**
 * Tag a parser error so the worker maps it to the right DocumentFailureReason.
 * Untagged errors fall back to the stage default in mapFailureReason.
 */
export function taggedIngestError(
  code: IngestErrorCode,
  message: string,
  cause?: unknown,
): Error {
  return Object.assign(new Error(message, { cause }), { code });
}

/**
 * Map a worker-pipeline failure to the user-visible DocumentFailureReason.
 * An explicit parser tag always wins; otherwise the stage decides: anything
 * thrown while parsing an untagged file means the file couldn't be read,
 * anything while embedding means the embedding call failed, and the rest
 * (download, chunking, Qdrant, DB) is a generic processing failure.
 */
export function mapFailureReason(
  stage: IngestStage,
  error: unknown,
): DocumentFailureReason {
  const code = (error as { code?: unknown } | null)?.code;
  if (
    code === "PASSWORD_PROTECTED" ||
    code === "CORRUPTED_FILE" ||
    code === "OCR_REQUIRED"
  ) {
    return code;
  }
  if (stage === "parse") return "CORRUPTED_FILE";
  if (stage === "embed") return "EMBEDDING_FAILED";
  return "PROCESSING_FAILED";
}
