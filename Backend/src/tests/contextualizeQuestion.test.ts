import { describe, expect, test } from "bun:test";
import {
  contextualizeQuestion,
} from "../services/contextualizeQuestion";
import type { HistoryTurn } from "../services/conversationHistory";

const HISTORY: HistoryTurn[] = [
  { role: "USER", content: "What was AES revenue in 2021?" },
  { role: "ASSISTANT", content: "AES revenue was $10M." },
];

describe("contextualizeQuestion", () => {
  test("returns the question untouched when history is empty", async () => {
    let calls = 0;
    const result = await contextualizeQuestion("What about 2022?", [], {
      generateText: async () => {
        calls++;
        return "should not run";
      },
    });

    expect(result).toBe("What about 2022?");
    expect(calls).toBe(0);
  });

  test("returns the rewritten standalone question", async () => {
    const result = await contextualizeQuestion("What about 2022?", HISTORY, {
      generateText: async () => "What was AES revenue in 2022?",
    });

    expect(result).toBe("What was AES revenue in 2022?");
  });

  test("passes history and follow-up to the generator", async () => {
    let seen = "";
    await contextualizeQuestion("Why did it fall?", HISTORY, {
      generateText: async ({ user }) => {
        seen = user;
        return "Why did AES revenue fall?";
      },
    });

    expect(seen).toContain("AES revenue in 2021?");
    expect(seen).toContain("Why did it fall?");
  });

  test("falls back to the original when the model returns empty", async () => {
    const result = await contextualizeQuestion("What about 2022?", HISTORY, {
      generateText: async () => "   ",
    });

    expect(result).toBe("What about 2022?");
  });

  test("falls back to the original when generation throws", async () => {
    const result = await contextualizeQuestion("What about 2022?", HISTORY, {
      generateText: async () => {
        throw new Error("LLM down");
      },
    });

    expect(result).toBe("What about 2022?");
  });

  test("trims a whitespace-only question to empty without calling the model", async () => {
    let calls = 0;
    const result = await contextualizeQuestion("   ", HISTORY, {
      generateText: async () => {
        calls++;
        return "should not run";
      },
    });

    expect(result).toBe("");
    expect(calls).toBe(0);
  });

  test("disables thinking so a long history cannot truncate the rewrite", async () => {
    let seen: { thinkingBudget?: number } = {};
    await contextualizeQuestion("What about 2022?", HISTORY, {
      generateText: async (args) => {
        seen = args;
        return "What was AES revenue in 2022?";
      },
    });

    expect(seen.thinkingBudget).toBe(0);
  });
});
