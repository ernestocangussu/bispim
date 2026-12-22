CREATE TABLE `busca_osm` (
	`id` integer PRIMARY KEY NOT NULL,
	`ate` integer NOT NULL
);
--> statement-breakpoint
INSERT INTO `busca_osm` (`id`, `ate`) VALUES (1, 0);--> statement-breakpoint
ALTER TABLE `lugar` ADD `osm_lat` real;--> statement-breakpoint
ALTER TABLE `lugar` ADD `osm_lng` real;--> statement-breakpoint
ALTER TABLE `lugar` ADD `osm_ref` text;--> statement-breakpoint
ALTER TABLE `lugar` ADD `osm_wikidata` text;--> statement-breakpoint
ALTER TABLE `lugar` ADD `osm_estado` text;--> statement-breakpoint
ALTER TABLE `lugar` ADD `osm_em` integer;--> statement-breakpoint
ALTER TABLE `lugar` ADD `osm_tentativas` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `lugar` ADD `osm_tipo` text;--> statement-breakpoint
ALTER TABLE `reserva` ADD `osm_lat` real;--> statement-breakpoint
ALTER TABLE `reserva` ADD `osm_lng` real;--> statement-breakpoint
ALTER TABLE `reserva` ADD `osm_ref` text;--> statement-breakpoint
ALTER TABLE `reserva` ADD `osm_wikidata` text;--> statement-breakpoint
ALTER TABLE `reserva` ADD `osm_estado` text;--> statement-breakpoint
ALTER TABLE `reserva` ADD `osm_em` integer;--> statement-breakpoint
ALTER TABLE `reserva` ADD `osm_tentativas` integer DEFAULT 0 NOT NULL;