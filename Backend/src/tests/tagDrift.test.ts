import { describe, expect, test } from "bun:test";
import { classifyStatement } from "../services/questionStatementClassifier";
import { detectStatementType } from "../services/chunking/statementDetector";
import type { StatementType } from "../services/chunking/types";

/**
 * Ingest-side tags and question-side hints must agree: if a section tags
 * as X, the canonical question about it must hint X — otherwise the
 * filter excludes the answer it was built to find.
 */
const PAIRS: Array<{
  title: string;
  body: string[];
  question: string;
  expected: StatementType;
}> = [
  {
    title: "Consolidated Balance Sheets",
    body: ["Total assets 90"],
    question: "What were total assets?",
    expected: "balance_sheet",
  },
  {
    title: "Statements of Income",
    body: ["Net income 10"],
    question: "What was net income?",
    expected: "income_statement",
  },
  {
    title: "Statements of Cash Flows",
    body: ["Net cash from operating activities 5"],
    question: "How much cash came from operating activities?",
    expected: "cash_flow",
  },
  {
    title: "Statement of Changes in Equity",
    body: ["Retained earnings 7"],
    question: "What are retained earnings?",
    expected: "equity",
  },
  {
    title: "Notes to Consolidated Financial Statements",
    body: ["Revenue recognition policy"],
    question: "Explain the notes to the financial statements.",
    expected: "notes",
  },
  {
    title: "Management's Discussion",
    body: ["Margins expanded"],
    question: "What does management's discussion say about margins?",
    expected: "mdna",
  },
  {
    title: "Balance Sheets",
    body: ["Deferred revenue 12"],
    question: "What is deferred revenue?",
    expected: "balance_sheet",
  },
  {
    title: "Abstract",
    body: ["We study rumors on social media."],
    question: "What does the abstract say about rumors?",
    expected: "abstract",
  },
  {
    title: "Methods",
    body: ["We train a classifier."],
    question: "What does the methods section describe?",
    expected: "methods",
  },
];

describe("tag drift guard", () => {
  for (const pair of PAIRS) {
    test(`ingest and question sides agree on ${pair.expected}`, () => {
      expect(detectStatementType(pair.title, pair.body)).toBe(pair.expected);
      expect(classifyStatement(pair.question).statementType).toBe(pair.expected);
    });
  }
});
