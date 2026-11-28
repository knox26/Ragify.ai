import { extractText, getDocumentProxy } from "unpdf";

import { taggedIngestError } from "../utils/ingestFailure";
import type { ParseDocumentParams, ParsedPage } from "./parserTypes";

export async function parsePdf({
  buffer,
}: ParseDocumentParams): Promise<ParsedPage[]> {
  let text: string[];
  let totalPages: number;

  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));

    ({ text, totalPages } = await extractText(pdf, {
      mergePages: false,
    }));
  } catch (error) {
    if (isPasswordError(error)) {
      throw taggedIngestError(
        "PASSWORD_PROTECTED",
        "PDF is password protected",
        error,
      );
    }
    throw new Error("PDF parsing failed", {
      cause: error,
    });
  }

  const pages = text
    .map((pageText, index) => ({
      pageNumber: index + 1,
      text: pageText.trim(),
    }))
    .filter((page) => page.text.length > 0);

  if (pages.length === 0 && totalPages > 0) {
    // Pages exist but none yielded text — a scanned/image-only PDF that
    // needs OCR, not an empty document.
    throw taggedIngestError(
      "OCR_REQUIRED",
      "PDF contains no extractable text (scanned images need OCR)",
    );
  }

  return pages;
}

/**
 * pdf.js rejects with a PasswordException (name + "password" message) when a
 * password is missing or wrong. Match the name first, message as backup.
 */
function isPasswordError(error: unknown): boolean {
  let current: unknown = error;
  const seen = new Set<unknown>();

  while (current && !seen.has(current)) {
    seen.add(current);
    const obj = current as Record<string, unknown>;
    if (obj.name === "PasswordException") return true;
    if (
      typeof obj.message === "string" &&
      /password|encrypted/i.test(obj.message)
    ) {
      return true;
    }
    current = obj.cause;
  }

  return false;
}
