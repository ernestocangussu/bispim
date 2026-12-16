import { defineConfig } from 'drizzle-kit';

// Gera as migrações SQL em migrations/; o wrangler aplica no D1 (local ou remoto).
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './migrations',
});
