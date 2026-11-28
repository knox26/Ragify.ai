/**
 * BM25 sparse vectors via Qdrant server-side inference.
 *
 * Previously hand-rolled (FNV-hashed TF over 30k dims, client-side IDF
 * guesswork); now the server tokenizes, stems, and weights with real BM25
 * (k1/b saturation, length norm, collection IDF), so this module is just
 * the Document builder both sides share. Ingest and query MUST use
 * identical options or their vectors mismatch.
 */

export const SPARSE_VECTOR_NAME = Bun.env.SPARSE_VECTOR_NAME ?? "bm25";
export const BM25_MODEL = "qdrant/bm25";

/**
 * Inference options shared by ingest and query. avg_len is the measured
 * mean chunk length over the eval corpus (3531 points); k/b stay at the
 * standard defaults, language/stemmer at English defaults.
 */
export const BM25_OPTIONS = {
  avg_len: 68,
  min_token_len: 2,
} as const;

export type Bm25Document = {
  text: string;
  model: string;
  options: typeof BM25_OPTIONS;
};

export function bm25Document(text: string): Bm25Document {
  return { text, model: BM25_MODEL, options: BM25_OPTIONS };
}
