import { describe, expect, test } from "bun:test";
import { classifyStatement } from "../services/questionStatementClassifier";

describe("classifyStatement", () => {
  test("empty question yields no hint", () => {
    expect(classifyStatement("   ")).toEqual({
      statementType: null,
      scope: null,
    });
  });

  test("explicit statement mention wins", () => {
    expect(classifyStatement("What does the balance sheet show?").statementType).toBe(
      "balance_sheet",
    );
    expect(
      classifyStatement("Summarize the cash flow statement.").statementType,
    ).toBe("cash_flow");
    expect(
      classifyStatement("Explain the notes to the financial statements.").statementType,
    ).toBe("notes");
  });

  test("line items map to their statement", () => {
    expect(classifyStatement("What was net income?").statementType).toBe(
      "income_statement",
    );
    expect(classifyStatement("What were total assets?").statementType).toBe(
      "balance_sheet",
    );
    expect(
      classifyStatement("How much came from operating activities?").statementType,
    ).toBe("cash_flow");
  });

  test("bare revenue and EPS map to income", () => {
    expect(classifyStatement("What was revenue in 2022?").statementType).toBe(
      "income_statement",
    );
    expect(classifyStatement("Is adjusted EPS accelerating?").statementType).toBe(
      "income_statement",
    );
  });

  test("bare assets maps to balance sheet", () => {
    expect(classifyStatement("List the company's major assets.").statementType).toBe(
      "balance_sheet",
    );
  });

  test("deferred revenue maps to balance sheet, never income", () => {
    expect(classifyStatement("What is deferred revenue?").statementType).toBe(
      "balance_sheet",
    );
  });

  test("two statements named yields no statement hint", () => {
    expect(
      classifyStatement("Compare the balance sheet and income statement.").statementType,
    ).toBe(null);
  });

  test("line items from two statements yield no statement hint", () => {
    expect(
      classifyStatement("Compare net income to total assets.").statementType,
    ).toBe(null);
  });

  test("unrelated question yields no statement hint", () => {
    expect(classifyStatement("Who is the CEO?").statementType).toBe(null);
  });

  test("explicit scope mention sets scope only", () => {
    expect(classifyStatement("What was consolidated revenue?")).toEqual({
      statementType: "income_statement",
      scope: "consolidated",
    });
    expect(classifyStatement("Show standalone profit.").scope).toBe("parent_company");
  });

  test("no scope mention yields null scope", () => {
    expect(classifyStatement("What was revenue?").scope).toBe(null);
  });

  test("'separate' alone does not imply parent company scope", () => {
    expect(classifyStatement("Show them as separate lines.").scope).toBe(null);
  });

  test("bare abstract maps to the abstract section", () => {
    expect(
      classifyStatement("What does the abstract say about rumors?").statementType,
    ).toBe("abstract");
  });

  test("section-phrased methods/results/conclusion map to paper sections", () => {
    expect(
      classifyStatement("What does the methods section describe?").statementType,
    ).toBe("methods");
    expect(
      classifyStatement("What is in the results section?").statementType,
    ).toBe("results");
    expect(
      classifyStatement("What does the conclusion section claim?").statementType,
    ).toBe("conclusion");
  });

  test("bare methods/results/conclusion words do not filter", () => {
    expect(
      classifyStatement("What previous methods do they compare against?").statementType,
    ).toBe(null);
    expect(classifyStatement("What were the results?").statementType).toBe(null);
    expect(classifyStatement("In conclusion, what won?").statementType).toBe(null);
  });
});