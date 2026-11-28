/**
 * Question-side statement classifier. Maps a question to the payload
 * metadata values retrieval should prefer, so statement-specific questions
 * stop retrieving chunks from the wrong statements.
 *
 * Rule-first and conservative: anything ambiguous yields null (no filter —
 * today's behavior). Explicit statement mentions win; line-item vocabulary
 * is shared with the ingest-side detector; a tiny question-phrased
 * shorthand covers bare terms like "revenue" and "EPS".
 */

import {
  matchBodyTypes,
  matchTitleTypes,
} from "./chunking/statementDetector";
import type { ConsolidationScope, StatementType } from "./chunking/types";

export type StatementHint = {
  statementType: StatementType | null;
  scope: ConsolidationScope | null;
};

/**
 * Bare terms that name a statement without naming it. "Deferred revenue" is
 * a balance-sheet liability, so it maps there — never to income.
 */
function matchShorthand(question: string): StatementType | null {
  if (/\bdeferred revenue\b/i.test(question)) return "balance_sheet";

  const hits = new Set<StatementType>();

  if (/\brevenue\b/i.test(question)) hits.add("income_statement");
  if (/\beps\b|\bearnings per share\b/i.test(question)) {
    hits.add("income_statement");
  }
  if (/\bassets\b/i.test(question)) hits.add("balance_sheet");

  return hits.size === 1 ? [...hits][0]! : null;
}

/**
 * Paper sections need explicit section phrasing — except "abstract", which
 * has no finance meaning. Bare "methods"/"results"/"conclusion" appear in
 * ordinary questions ("What methods do they compare?", "In conclusion…")
 * and must never filter.
 */
const PAPER_QUESTION_MATCHERS: Array<{ type: StatementType; patterns: RegExp[] }> = [
  { type: "abstract", patterns: [/\babstract\b/i] },
  { type: "methods", patterns: [/\bmethods?\b\s+section\b/i, /\bmethodology\b\s+section\b/i] },
  { type: "results", patterns: [/\bresults?\b\s+section\b/i] },
  { type: "conclusion", patterns: [/\bconclusions?\b\s+section\b/i] },
];

function matchPaperQuestion(question: string): StatementType[] {
  const out: StatementType[] = [];

  for (const { type, patterns } of PAPER_QUESTION_MATCHERS) {
    if (patterns.some((re) => re.test(question)) && !out.includes(type)) {
      out.push(type);
    }
  }

  return out;
}

/**
 * Scope needs an explicit mention. Deliberately NOT reusing
 * detectConsolidation: its "separate"/"company alone" patterns are tuned
 * for statement text and misfire on questions.
 */
function matchScope(question: string): ConsolidationScope | null {
  if (/\bconsolidated\b/i.test(question)) return "consolidated";
  if (/\bstandalone\b|\bparent company\b|\bunconsolidated\b/i.test(question)) {
    return "parent_company";
  }
  return null;
}

export function classifyStatement(question: string): StatementHint {
  const trimmed = question.trim();

  if (!trimmed) {
    return { statementType: null, scope: null };
  }

  let statementType: StatementType | null = null;
  const titles = matchTitleTypes(trimmed);
  const paper = matchPaperQuestion(trimmed);
  const explicit = [...titles, ...paper];

  if (explicit.length === 1) {
    statementType = explicit[0]!;
  } else if (explicit.length === 0) {
    const bodies = matchBodyTypes(trimmed);

    if (bodies.length === 1) {
      statementType = bodies[0]!;
    } else if (bodies.length === 0) {
      statementType = matchShorthand(trimmed);
    }
  }

  return { statementType, scope: matchScope(trimmed) };
}
