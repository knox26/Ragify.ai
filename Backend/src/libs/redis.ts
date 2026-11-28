import IORedis from "ioredis";

import { requireEnv } from "../utils/requireEnv";

export const redis = new IORedis(requireEnv("REDIS_URL"), {
  maxRetriesPerRequest: null,
});
