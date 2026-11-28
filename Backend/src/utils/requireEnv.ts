/**
 * Fail-fast config guards. A missing secret must crash the process at boot
 * with a clear message — never silently degrade (an "undefined" pepper
 * suffix, zero presigned URLs, request-time auth failures).
 */
export function requireEnv(name: string): string {
  const value = Bun.env[name];
  if (!value) {
    throw new Error(`${name} is not configured`);
  }
  return value;
}

export function requirePositiveIntEnv(name: string): number {
  const value = Number(Bun.env[name]);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}
