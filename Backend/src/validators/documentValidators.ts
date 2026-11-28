import { z } from "zod";

export const MAX_FILE_SIZE = 100 * 1024 * 1024; // 100 MB

const ALLOWED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/markdown",
  "text/x-markdown", // legacy — parser already handles it
] as const;

export const documentInitSchema = z.object({
  // Client-generated idempotency key. A retry after a lost response reuses
  // the same documentId, so the server returns the existing upload instead
  // of creating an orphaned document + R2 multipart.
  documentId: z.uuid(),

  fileName: z.string().min(1).max(255),

  fileSize: z
    .number()
    .int()
    .positive()
    .max(MAX_FILE_SIZE, "Maximum file size is 100MB"),

  mimeType: z.enum(ALLOWED_MIME_TYPES),
});

export const completeUploadSchema = z.object({
  documentId: z.uuid(),

  chunks: z
    .array(
      z.object({
        chunkNumber: z.number().int().positive(),
        etag: z.string().min(1),
      }),
    )
    .min(1, "At least one uploaded chunk is required"),
});
