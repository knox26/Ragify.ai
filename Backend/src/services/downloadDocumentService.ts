import { GetObjectCommand } from "@aws-sdk/client-s3";

import { r2Client } from "../libs/r2Client";
import { BUCKET_NAME } from "./r2Service";
import { MAX_FILE_SIZE } from "../validators/documentValidators";

interface DownloadDocumentParams {
  r2Key: string;
}

export async function downloadDocument({
  r2Key,
}: DownloadDocumentParams): Promise<Buffer> {
  const response = await r2Client.send(
    new GetObjectCommand({
      Bucket: BUCKET_NAME,
      Key: r2Key,
    }),
  );

  if (!response.Body) {
    throw new Error(`Document "${r2Key}" not found in R2`);
  }

  // Defense in depth for H1: refuse to buffer an over-cap object even if it
  // somehow passed complete-upload verification (whole-file buffer + worker
  // concurrency 1 makes an unbounded download an OOM vector).
  if (
    typeof response.ContentLength === "number" &&
    response.ContentLength > MAX_FILE_SIZE
  ) {
    throw new Error(`Document "${r2Key}" exceeds the maximum file size`);
  }

  return Buffer.from(await response.Body.transformToByteArray());
}
