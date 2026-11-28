import { qdrantClient } from "../db/qdrantClient";
import { withRateLimitRetry } from "../utils/retry";
import { generateEmbedding } from "./embeddingService";
import type { ConsolidationScope, StatementType } from "./chunking/types";
import type { QdrantChunkPayload } from "./qdrantCollectionService";
import {
  SPARSE_VECTOR_NAME,
  bm25Document,
  type Bm25Document,
} from "./sparseVectorService";

const QDRANT_COLLECTION = Bun.env.QDRANT_COLLECTION;

if (!QDRANT_COLLECTION) {
  throw new Error("QDRANT_COLLECTION is not configured");
}

const collectionName = QDRANT_COLLECTION;

export const CHAT_TOP_K = Number(Bun.env.CHAT_TOP_K ?? 8);

export type RetrievedChunk = {
  documentId: string;
  fileName: string;
  chunkIndex: number;
  text: string;
  pageStart: number;
  pageEnd: number;
  score: number;
  /** Section context from payload (Fix B1). Absent on pre-Phase-2 points. */
  parentText?: string;
  /** Statement tag from payload. Absent on untagged points. */
  statementType?: string;
  /** Scope tag from payload. Absent on untagged points. */
  consolidationScope?: string;
};

/**
 * Multi-tenancy boundary for every retrieval. The userId condition is ALWAYS
 * present — a documentId alone never grants access. Adding a documentId scopes
 * the query to one document (global chat leaves it unset).
 *
 * Optional metadata narrows the pool WITHOUT risking recall: the should-list
 * always retains the cross-cutting sections (notes, mdna) and the fallback
 * buckets (other, unspecified), so only chunks positively tagged as a
 * DIFFERENT statement/scope are excluded. Untagged points are retained via
 * an `is_empty` branch.
 */
export type MetadataHint = {
  statementType?: StatementType | null;
  scope?: ConsolidationScope | null;
};

/**
 * Buckets always retained alongside a filter target: cross-cutting
 * sections plus the fallbacks. Shared with the eval precision check so
 * the two can never disagree — both go through retainedForStatement.
 */
export const STATEMENT_RETAINED = ["notes", "mdna", "other"];
export const SCOPE_RETAINED = ["unspecified"];

/** Paper sections keep only the fallback bucket (no notes/mdna there). */
const PAPER_STATEMENT_TYPES = ["abstract", "methods", "results", "conclusion"];
const PAPER_RETAINED = ["other"];

export function retainedForStatement(target: string | null): string[] {
  return target !== null && PAPER_STATEMENT_TYPES.includes(target)
    ? PAPER_RETAINED
    : STATEMENT_RETAINED;
}

type MetadataShouldCondition =
  | {
      key: "statementType" | "consolidationScope";
      match: { value: string };
    }
  // Untagged (pre-Phase-2) points carry neither key — the is_empty branch
  // keeps them in the pool instead of silently dropping the old corpus.
  | {
      is_empty: { key: "statementType" | "consolidationScope" };
    };

type MustCondition =
  | { key: "userId"; match: { value: string } }
  | { key: "documentId"; match: { value: string } }
  | { should: MetadataShouldCondition[] };

export function buildRetrievalFilter(
  userId: string,
  documentId?: string | null,
  metadata?: MetadataHint,
) {
  const must: MustCondition[] = [
    {
      key: "userId",
      match: { value: userId },
    },
  ];

  if (documentId) {
    must.push({
      key: "documentId",
      match: { value: documentId },
    });
  }

  if (metadata?.statementType) {
    const values = [metadata.statementType, ...retainedForStatement(metadata.statementType)].filter(
      (value, index, all) => all.indexOf(value) === index,
    );

    must.push({
      should: [
        ...values.map((value) => ({
          key: "statementType" as const,
          match: { value },
        })),
        { is_empty: { key: "statementType" as const } },
      ],
    });
  }

  if (metadata?.scope) {
    const values = [metadata.scope, ...SCOPE_RETAINED].filter(
      (value, index, all) => all.indexOf(value) === index,
    );

    must.push({
      should: [
        ...values.map((value) => ({
          key: "consolidationScope" as const,
          match: { value },
        })),
        { is_empty: { key: "consolidationScope" as const } },
      ],
    });
  }

  return { must };
}

/**
 * Defensive payload cast. Qdrant payloads are untyped JSON; a malformed point
 * (missing text/documentId) is filtered out rather than crashing the stream.
 */
export function toRetrievedChunk(
  point: { score?: number; payload?: unknown },
  userId: string,
): RetrievedChunk | null {
  const payload = point.payload as Partial<QdrantChunkPayload> | null;

  if (!payload) {
    return null;
  }

  const { documentId, chunkIndex, text, pageStart, pageEnd } = payload;

  if (
    typeof documentId !== "string" ||
    typeof chunkIndex !== "number" ||
    typeof text !== "string" ||
    !text.trim() ||
    typeof pageStart !== "number" ||
    typeof pageEnd !== "number"
  ) {
    return null;
  }

  // Defense in depth: the Qdrant filter already scopes by userId, but a
  // cross-tenant point that slips through must never be served.
  if (payload.userId !== userId) {
    return null;
  }

  const chunk: RetrievedChunk = {
    documentId,
    // Old points (ingested before fileName was added) lack the field — fall
    // back to the generic label so sources keep a sane name instead of "undefined".
    fileName:
      typeof payload.fileName === "string" ? payload.fileName : "Document",
    chunkIndex,
    text,
    pageStart,
    pageEnd,
    score: typeof point.score === "number" ? point.score : 0,
  };

  // Pre-Phase-2 points lack parent context — leave absent (Fix B1 degrades
  // to child-only text for them instead of crashing or fabricating).
  if (typeof payload.parentText === "string" && payload.parentText.trim()) {
    chunk.parentText = payload.parentText;
  }

  if (typeof payload.statementType === "string" && payload.statementType.trim()) {
    chunk.statementType = payload.statementType;
  }

  if (
    typeof payload.consolidationScope === "string" &&
    payload.consolidationScope.trim()
  ) {
    chunk.consolidationScope = payload.consolidationScope;
  }

  return chunk;
}

/**
 * Pure hybrid-query builder — extracted for testability. One round-trip:
 * Qdrant runs the dense and sparse prefetches in parallel (each over-scoped
 * 3x), then fuses them with reciprocal rank fusion. The fused `score` is a
 * rank signal, not a cosine similarity — informational only.
 */
export function buildHybridQuery({
  vector,
  sparse,
  filter,
  topK,
}: {
  vector: number[];
  sparse: Bm25Document;
  filter: ReturnType<typeof buildRetrievalFilter>;
  topK: number;
}) {
  return {
    prefetch: [
      { query: vector, limit: topK * 3, filter },
      { query: sparse, limit: topK * 3, filter, using: SPARSE_VECTOR_NAME },
    ],
    query: { fusion: "rrf" },
    limit: topK,
    filter,
    with_payload: true,
  };
}

export async function retrieveChunks({
  userId,
  query,
  documentId,
  topK = CHAT_TOP_K,
  metadata,
}: {
  userId: string;
  query: string;
  documentId?: string | null;
  topK?: number;
  metadata?: MetadataHint;
}): Promise<RetrievedChunk[]> {
  const vector = await generateEmbedding({
    text: query,
    taskType: "RETRIEVAL_QUERY",
  });

  const sparse = bm25Document(query);

  const filter = buildRetrievalFilter(userId, documentId, metadata);

  // One retry on a transient Qdrant failure (429 / socket hiccup) with a
  // short budget for the chat path. Exhaustion rethrows, so callers keep
  // their exact fail-open behavior.
  const result = await withRateLimitRetry(
    () =>
      qdrantClient.query(
        collectionName,
        buildHybridQuery({ vector, sparse, filter, topK }),
      ),
    { attempts: 2, maxDelayMs: 2_000 },
  );

  const chunks: RetrievedChunk[] = [];

  for (const point of result.points) {
    const chunk = toRetrievedChunk(point, userId);

    if (chunk) {
      chunks.push(chunk);
    }
  }

  return chunks;
}
