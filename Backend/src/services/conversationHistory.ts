/**
 * Conversation history helpers for multi-turn chat.
 *
 * Pure and dependency-free: the controller owns the prisma fetch, these
 * helpers only shape turns for the rewrite prompt and the Gemini contents
 * array. Windowing is newest-first so recent turns survive the budgets.
 */

export type HistoryTurn = {
  role: "USER" | "ASSISTANT";
  content: string;
};

// NOTE: despite the name, this counts chat-message ROWS, not user/assistant
// turns — 6 rows ≈ 3 turns. The controller's `take` and capTurns both use it
// as a row budget.
export const HISTORY_MAX_TURNS = Number(Bun.env.HISTORY_MAX_TURNS ?? 6);
export const HISTORY_MAX_CHARS = Number(Bun.env.HISTORY_MAX_CHARS ?? 4000);

/**
 * Trim, drop empties, keep the newest turns within the turn + char budgets,
 * and merge consecutive same-role turns (Gemini contents require alternating
 * user/model roles; back-to-back USER rows happen after a failed stream that
 * persisted no assistant message).
 */
function capTurns(turns: HistoryTurn[]): HistoryTurn[] {
  const cleaned = turns
    .map((turn) => ({ role: turn.role, content: turn.content.trim() }))
    .filter((turn) => turn.content.length > 0)
    .slice(-HISTORY_MAX_TURNS);

  let used = 0;
  const kept: HistoryTurn[] = [];

  for (let i = cleaned.length - 1; i >= 0; i--) {
    const turn = cleaned[i];

    if (used + turn.content.length > HISTORY_MAX_CHARS && kept.length > 0) {
      break;
    }

    used += turn.content.length;
    kept.unshift(turn);
  }

  const merged: HistoryTurn[] = [];

  for (const turn of kept) {
    const prev = merged[merged.length - 1];

    if (prev && prev.role === turn.role) {
      prev.content += `\n${turn.content}`;
    } else {
      merged.push({ ...turn });
    }
  }

  return merged;
}

/**
 * "Human: ...\nAssistant: ..." block for the contextualize prompt.
 * Empty string when there is no usable history.
 */
export function formatHistoryForRewrite(turns: HistoryTurn[]): string {
  return capTurns(turns)
    .map((turn) => `${turn.role === "USER" ? "Human" : "Assistant"}: ${turn.content}`)
    .join("\n");
}

/**
 * History mapped to Gemini roles for the chat contents array. The caller
 * appends the current excerpts + question as the final user turn.
 */
export function toModelHistory(
  turns: HistoryTurn[],
): Array<{ role: "user" | "model"; text: string }> {
  return capTurns(turns).map((turn) => ({
    role: turn.role === "USER" ? "user" : "model",
    text: turn.content,
  }));
}
