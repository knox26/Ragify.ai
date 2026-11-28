import { requirePositiveIntEnv } from "./requireEnv";

const chunkSize: number =
  requirePositiveIntEnv("UPLOAD_CHUNK_SIZE") * 1024 * 1024;

export function calculateMultipartInfo(fileSize: number) {
  
  const totalChunks: number = Math.ceil(fileSize / chunkSize);

  if (totalChunks > 10_000) {
    throw new Error("Too many multipart parts.");
  }

  return {
    chunkSize,
    totalChunks,
  };
}