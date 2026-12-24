-- Os pontos achados pela regra antiga voltam a pendentes: a fila os busca de novo com a regra nova. O pino do link
-- (`lat`, `lng`) e `atualizado_em`, que é a versão da reserva, não mudam.
UPDATE `lugar` SET `osm_lat` = NULL, `osm_lng` = NULL, `osm_ref` = NULL, `osm_wikidata` = NULL, `osm_tipo` = NULL,
  `osm_estado` = NULL, `osm_em` = NULL, `osm_tentativas` = 0 WHERE `osm_lat` IS NOT NULL;--> statement-breakpoint
UPDATE `reserva` SET `osm_lat` = NULL, `osm_lng` = NULL, `osm_ref` = NULL, `osm_wikidata` = NULL,
  `osm_estado` = NULL, `osm_em` = NULL, `osm_tentativas` = 0 WHERE `osm_lat` IS NOT NULL;
