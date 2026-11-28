/**
 * Statement-type + consolidation tagging. Pure heuristic function —
 * deterministic and inspectable, no LLM in the hot ingestion path.
 * Runs per section/table; the tag is stamped onto every child.
 */

import type { ConsolidationScope, StatementType } from "./types";

type TitleMatcher = { type: StatementType; patterns: RegExp[] };

const TITLE_MATCHERS: TitleMatcher[] = [
  // notes first: a "Notes to ..." title wins over body line-item keywords.
  { type: "notes", patterns: [/\bnotes to\b/i] },
  {
    type: "income_statement",
    patterns: [
      /\bincome statements?\b/i,
      /\bstatements?\b.{0,20}\bof income\b/i,
      /\bstatement of operations\b/i,
      /\bprofit and loss\b/i,
      // Bare "earnings" only — "retained earnings" is an equity line item.
      /\b(?<!retained\s)earnings\b/i,
    ],
  },
  {
    type: "cash_flow",
    patterns: [/\bcash flows?\b/i, /\bstatement of cash\b/i],
  },
  {
    type: "balance_sheet",
    patterns: [/\bbalance sheets?\b/i, /\bstatement of financial position\b/i],
  },
  {
    type: "equity",
    patterns: [
      /\bstockholders\b/i,
      /\bshareholders\b/i,
      /\bchanges in equity\b/i,
      /\bstatement of changes\b/i,
      /\bretained earnings\b/i,
    ],
  },
  {
    type: "mdna",
    patterns: [/\bmanagement'?s discussion\b/i, /\bmd&a\b/i, /\bresults of operations\b/i],
  },
];

/**
 * Paper section titles. Checked AFTER the finance titles so "Results of
 * Operations" stays mdna; bare words are fine here because titles ARE
 * sections. Questions use stricter phrasing (see questionStatementClassifier).
 */
const PAPER_TITLE_MATCHERS: TitleMatcher[] = [
  { type: "abstract", patterns: [/\babstract\b/i] },
  { type: "methods", patterns: [/\bmethods?\b/i, /\bmethodology\b/i] },
  { type: "results", patterns: [/\bresults?\b/i] },
  { type: "conclusion", patterns: [/\bconclusions?\b/i] },
];

const BODY_MATCHERS: TitleMatcher[] = [
  { type: "balance_sheet", patterns: [/\bcurrent assets\b/i, /\btotal assets\b/i, /\bliabilities\b/i] },
  { type: "income_statement", patterns: [/\bnet income\b/i, /\btotal revenue\b/i] },
  { type: "cash_flow", patterns: [/\boperating activities\b/i, /\bnet cash\b/i] },
  { type: "equity", patterns: [/\bretained earnings\b/i] },
];

function matchesAny(text: string, matchers: TitleMatcher[]): StatementType | null {
  for (const { type, patterns } of matchers) {
    if (patterns.some((re) => re.test(text))) return type;
  }
  return null;
}

function matchesAll(text: string, matchers: TitleMatcher[]): StatementType[] {
  const out: StatementType[] = [];

  for (const { type, patterns } of matchers) {
    if (patterns.some((re) => re.test(text)) && !out.includes(type)) {
      out.push(type);
    }
  }

  return out;
}

/** Every title-vocabulary hit, priority order — for question classification. */
export function matchTitleTypes(text: string): StatementType[] {
  return matchesAll(text, TITLE_MATCHERS);
}

/** Every line-item hit, priority order — for question classification. */
export function matchBodyTypes(text: string): StatementType[] {
  return matchesAll(text, BODY_MATCHERS);
}

/**
 * Title match wins; body line-item keywords apply only when the title is
 * absent/ambiguous. Priority: notes > income_statement > cash_flow >
 * balance_sheet > equity > mdna.
 */
export function detectStatementType(
  title: string | null,
  bodyLines: string[],
): StatementType {
  if (title) {
    const hit = matchesAny(title, TITLE_MATCHERS);
    if (hit) return hit;
    const paperHit = matchesAny(title, PAPER_TITLE_MATCHERS);
    if (paperHit) return paperHit;
  }

  if (bodyLines.length > 0) {
    const hit = matchesAny(bodyLines.join("\n"), BODY_MATCHERS);
    if (hit) return hit;
  }

  return "other";
}

export function detectConsolidation(
  title: string | null,
  bodyLines: string[],
): ConsolidationScope {
  const haystack = [title ?? "", ...bodyLines].join("\n");
  if (/\bconsolidated\b/i.test(haystack)) return "consolidated";
  if (/\bstandalone\b|\bparent company\b|\bcompany alone\b|\bseparate\b/i.test(haystack)) {
    return "parent_company";
  }
  return "unspecified";
}
