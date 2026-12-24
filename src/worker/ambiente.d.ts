// Segredo opcional: fora de `secrets.required` (wrangler.jsonc), o `wrangler types` não o declara.
interface __BaseEnv_Env {
  DONO_ID?: string;
  // Chave da AeroDataBox (F17): sem ela, a busca de voo responde 503.
  AERODATABOX_KEY?: string;
  // Chave da Geoapify (F10, PR 3): sem ela, os lugares ficam sem tipo e sem ponto aproximado.
  GEOAPIFY_KEY?: string;
  // Endereço do repositório público, no User-Agent dos pedidos ao Transitous (F12, PR 3b), que exige um contato: sem ele, o
  // tempo de transporte fica desligado.
  REPOSITORIO_URL?: string;
}
