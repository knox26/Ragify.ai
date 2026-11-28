import { PrismaClient } from "@prisma/client";
// Import the driver adapter for your specific database (example uses PostgreSQL)
import { PrismaPg } from "@prisma/adapter-pg";
import { requireEnv } from "../utils/requireEnv";

// Initialize the adapter according to your driver's requirements
const adapter = new PrismaPg({ connectionString: requireEnv("DATABASE_URL") });

// Pass the adapter instance to PrismaClient
const prisma : PrismaClient = new PrismaClient({ adapter });
export default prisma;