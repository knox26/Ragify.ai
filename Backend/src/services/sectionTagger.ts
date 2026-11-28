/**
 * Ingest-time chunk tag enrichment. Two rules, both fail-open:
 *
 * 1. Scope backfill (free, sync): chunks the rules left "unspecified"
 *    inherit the document-level consolidation scope.
 * 2. Section retag (bounded LLM): section groups stuck on "other" get one
 *    classification call each, capped per document.
 *
 * Never throws for production callers — any failure keeps the original tags.
 */

import { generateText } from "./chatService";
import { withRateLimitRetry } from "../utils/retry";
import { detectConsolidation } from "./chunking/statementDetector";
import type {
  Chunk,
  ConsolidationScope,
  StatementType,
} from "./chunking/types";

export type SectionTagger = (input: {
  title: string;
  sample: string;
}) => Promise<StatementType | null>;

export type EnrichOptions = {
  /** Injected classifier for tests. Default: llmTagSection. */
  tagSection?: SectionTagger;
  /** Max LLM-classified sections per document. Default 10. */
  maxSections?: number;
};

const DEFAULT_MAX_SECTIONS = 10;
const SAMPLE_CHARS = 800;

export const SECTION_TAG_SYSTEM = [
  "You classify a document section into one type for a document search system.",
  'Return ONLY a JSON object: {"statementType": "<one of: balance_sheet, income_statement, cash_flow, equity, notes, mdna, abstract, methods, results, conclusion, other>"}.',
  "Pick the most specific type that fits. Use other when none fits.",
  "No text outside the JSON.",
].join("\n");

const STATEMENT_TYPES: ReadonlySet<string> = new Set([
  "balance_sheet",
  "income_statement",
  "cash_flow",
  "equity",
  "notes",
  "mdna",
  "abstract",
  "methods",
  "results",
  "conclusion",
  "other",
]);

export function parseSectionTagResponse(raw: string): StatementType | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/, "");
  const objectMatch = cleaned.match(/\{[\s\S]*\}/);

  if (!objectMatch) return null;

  let parsed: { statementType?: unknown };

  try {
    parsed = JSON.parse(objectMatch[0]);
  } catch {
    return null;
  }

  return typeof parsed.statementType === "string" &&
    STATEMENT_TYPES.has(parsed.statementType)
    ? (parsed.statementType as StatementType)
    : null;
}

export async function llmTagSection(
  input: { title: string; sample: string },
  options: { generateText?: typeof generateText } = {},
): Promise<StatementType | null> {
  try {
    const generate = options.generateText ?? generateText;
    const raw = await withRateLimitRetry(() =>
      generate({
        system: SECTION_TAG_SYSTEM,
        user: `Title: ${input.title}\n\nExcerpt:\n${input.sample}`,
        maxOutputTokens: 128,
        // Single-label classification needs no reasoning; thinking would
        // eat the whole output budget and truncate the verdict.
        thinkingBudget: 0,
      }),
    );

    return parseSectionTagResponse(raw);
  } catch {
    return null;
  }
}

export async function enrichChunkTags(
  chunks: Chunk[],
  fullText: string,
  options: EnrichOptions = {},
): Promise<Chunk[]> {
  if (chunks.length === 0) {
    return [];
  }

  const maxSections = options.maxSections ?? DEFAULT_MAX_SECTIONS;
  const tagSection = options.tagSection ?? llmTagSection;

  // 1. Document-level scope backfill for unspecified chunks.
  const docScope: ConsolidationScope = detectConsolidation(null, [fullText]);
  let out = chunks;

  if (docScope !== "unspecified") {
    out = out.map((chunk) =>
      chunk.consolidationScope === "unspecified"
        ? { ...chunk, consolidationScope: docScope }
        : chunk,
    );
  }

  // 2. Retag section groups the rules left as "other", oldest first.
  const groups = new Map<string, Chunk[]>();

  for (const chunk of out) {
    const key = chunk.sectionPath.join("\0");
    const list = groups.get(key) ?? [];
    list.push(chunk);
    groups.set(key, list);
  }

  const untagged = [...groups.entries()]
    .filter(([, group]) => group.every((chunk) => chunk.statementType === "other"))
    .slice(0, Math.max(0, maxSections));

  const retagged = new Map<string, StatementType>();

  for (const [key, group] of untagged) {
    try {
      const tag = await tagSection({
        title: group[0]!.sectionPath.at(-1) ?? "",
        sample: group[0]!.text.slice(0, SAMPLE_CHARS),
      });

      if (tag && tag !== "other") {
        retagged.set(key, tag);
      }
    } catch {
      // Keep "other" for this section.
    }
  }

  if (retagged.size === 0) {
    return out;
  }

  return out.map((chunk) => {
    const tag = retagged.get(chunk.sectionPath.join("\0"));
    return tag ? { ...chunk, statementType: tag } : chunk;
  });
}
