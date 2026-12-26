import { existsSync } from "node:fs";
import { defineConfig } from "drizzle-kit";

// drizzle-kit runs in Node, not in the Worker, so it does not read .dev.vars on its own.
// A DATABASE_URL already in the environment (CI, production migrations) takes precedence.
if (!process.env.DATABASE_URL && existsSync(".dev.vars")) {
  process.loadEnvFile(".dev.vars");
}

export default defineConfig({
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "",
  },
});
