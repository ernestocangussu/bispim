CREATE TABLE IF NOT EXISTS `voo_busca` (
	`chave` text PRIMARY KEY NOT NULL,
	`resultado` text NOT NULL,
	`expira_em` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `voo_busca_expira_em_idx` ON `voo_busca` (`expira_em`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `voo_cota` (
	`mes` text PRIMARY KEY NOT NULL,
	`usadas` integer DEFAULT 0 NOT NULL
);
