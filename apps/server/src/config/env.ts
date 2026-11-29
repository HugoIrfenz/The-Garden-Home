import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../../../');
dotenv.config({ path: path.join(repoRoot, '.env'), override: true });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  WEB_ORIGIN: z.string().default('http://localhost:5173'),
  PERSISTENCE: z.enum(['mysql', 'memory']).default('mysql'),
  DATABASE_URL: z
    .string()
    .default('mysql://garden:garden_local_pass@127.0.0.1:3306/garden_house'),
  AI_PROVIDER: z.enum(['local', 'openai']).default('local'),
  AI_ENABLED: z
    .string()
    .transform((v) => v === 'true')
    .default('false'),
  OPENAI_API_KEY: z.string().default(''),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  AI_MAX_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(12000),
  AI_MAX_CALLS_PER_RUN: z.coerce.number().int().min(1).max(1000).default(100),
  AI_RUN_BUDGET_USD: z.coerce.number().min(0).max(100).default(1.0),
  AI_TOTAL_DEV_BUDGET_USD: z.coerce.number().min(0).max(100).default(5.0),
});

export type AppEnv = z.infer<typeof EnvSchema>;

export function loadEnv(): AppEnv {
  return EnvSchema.parse(process.env);
}

export function getRepoRoot(): string {
  return repoRoot;
}
