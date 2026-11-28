import { describe, expect, test } from "bun:test";
import {
  HISTORY_MAX_CHARS,
  HISTORY_MAX_TURNS,
  formatHistoryForRewrite,
  toModelHistory,
  type HistoryTurn,
} from "../services/conversationHistory";

function turn(role: HistoryTurn["role"], content: string): HistoryTurn {
  return { role, content };
}

describe("formatHistoryForRewrite", () => {
  test("labels Human/Assistant turns in order", () => {
    const text = formatHistoryForRewrite([
      turn("USER", "What was AES revenue in 2021?"),
      turn("ASSISTANT", "AES revenue was $10M."),
    ]);

    expect(text).toBe(
      "Human: What was AES revenue in 2021?\nAssistant: AES revenue was $10M.",
    );
  });

  test("returns empty string for empty history", () => {
    expect(formatHistoryForRewrite([])).toBe("");
  });

  test("drops whitespace-only turns", () => {
    const text = formatHistoryForRewrite([
      turn("USER", "   "),
      turn("USER", "Real question?"),
    ]);

    expect(text).toBe("Human: Real question?");
  });

  test("keeps the newest turns within the turn budget", () => {
    const turns = Array.from(
      { length: HISTORY_MAX_TURNS + 3 },
      (_, i) => turn(i % 2 === 0 ? "USER" : "ASSISTANT", `turn ${i}`),
    );

    const text = formatHistoryForRewrite(turns);

    expect(text).not.toContain("turn 0");
    expect(text).toContain(`turn ${HISTORY_MAX_TURNS + 2}`);
  });

  test("merges consecutive same-role turns", () => {
    const text = formatHistoryForRewrite([
      turn("USER", "First ask."),
      turn("USER", "Second ask."),
    ]);

    expect(text).toBe("Human: First ask.\nSecond ask.");
  });
});

describe("history char budget", () => {
  test("newest turn survives even when it exceeds the budget alone", () => {
    const big = "x".repeat(HISTORY_MAX_CHARS + 100);
    const text = formatHistoryForRewrite([
      turn("USER", "Old question?"),
      turn("ASSISTANT", big),
    ]);

    expect(text).toContain(big);
    expect(text).not.toContain("Old question?");
  });
});

describe("toModelHistory", () => {
  test("maps USER/ASSISTANT to user/model roles", () => {
    const history = toModelHistory([
      turn("USER", "Hi"),
      turn("ASSISTANT", "Hello"),
    ]);

    expect(history).toEqual([
      { role: "user", text: "Hi" },
      { role: "model", text: "Hello" },
    ]);
  });

  test("returns empty array for empty history", () => {
    expect(toModelHistory([])).toEqual([]);
  });
});
