// Segredo opcional: fora de `secrets.required` (wrangler.jsonc), o `wrangler types` não o declara.
interface __BaseEnv_Env {
  DONO_ID?: string;
  // Chave da AeroDataBox (F17): sem ela, a busca de voo responde 503.
  AERODATABOX_KEY?: string;
}
