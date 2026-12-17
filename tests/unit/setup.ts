import { applyD1Migrations, env } from 'cloudflare:test';

// Banco D1 local e limpo em cada execução: aplica as migrações versionadas do repositório.
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
