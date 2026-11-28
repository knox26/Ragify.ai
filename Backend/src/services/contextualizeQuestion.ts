/**
 * Follow-up contextualizer for multi-turn chat.
 *
 * Rewrites a follow-up message into a standalone retrieval question using
 * the conversation history (the "condense question" pattern), so the rest
 * of the pipeline — route, rewrite, retrieve, gap-fill, rerank — runs on a
 * question that resolves pronouns and implicit entities.
 *
 * Fail-open: empty history, a disabled flag, an empty model reply, or any
 * error returns the original question untouched.
 */

import { generateText } from "./chatService";
import { withRateLimitRetry } from "../utils/retry";
import {
  formatHistoryForRewrite,
  type HistoryTurn,
} from "./conversationHistory";

export const CONTEXTUALIZE_ENABLED =
  (Bun.env.CONTEXTUALIZE_ENABLED ?? "true") !== "false";

// A rewritten question is short; cap the output so the call stays cheap.
const CONTEXTUALIZE_MAX_OUTPUT_TOKENS = 512;

export const CONTEXTUALIZE_SYSTEM = [
  "You rewrite a follow-up message into a standalone question for a document search system.",
  "Use the chat history to resolve pronouns (it, that, them) and implicit entities.",
  "If the message is already standalone, return it unchanged.",
  "Return ONLY the rewritten question. No quotes, no preamble, no explanation.",
].join("\n");

export type ContextualizeOptions = {
  /** Injected generator for tests. Default: chatService.generateText. */
  generateText?: typeof generateText;
};

/**
 * Rewrite `question` against `history`. Never throws for production callers —
 * every failure path returns the trimmed original.
 */
export async function contextualizeQuestion(
  question: string,
  history: HistoryTurn[] = [],
  options: ContextualizeOptions = {},
): Promise<string> {
  const cleaned = question.trim();
  const block = formatHistoryForRewrite(history);

  if (!CONTEXTUALIZE_ENABLED || !cleaned || !block) {
    return cleaned;
  }

  try {
    const generate = options.generateText ?? generateText;
    const raw = await withRateLimitRetry(() =>
      generate({
        system: CONTEXTUALIZE_SYSTEM,
        user: `<Chat History>\n${block}\n\n<Follow Up Message>\n${cleaned}`,
        maxOutputTokens: CONTEXTUALIZE_MAX_OUTPUT_TOKENS,
        thinkingBudget: 0,
      }),
    );

    const rewritten = raw.trim();
    return rewritten.length > 0 ? rewritten : cleaned;
  } catch {
    return cleaned;
  }
}
