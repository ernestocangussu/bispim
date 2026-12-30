CREATE TABLE `capa` (
	`viagem_id` text PRIMARY KEY NOT NULL,
	`id` text NOT NULL,
	`cidade` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`largura_km` real NOT NULL,
	`chave_claro` text NOT NULL,
	`chave_escuro` text NOT NULL,
	`criado_em` integer NOT NULL,
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `capa_id_unique` ON `capa` (`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `capa_chave_claro_unique` ON `capa` (`chave_claro`);--> statement-breakpoint
CREATE UNIQUE INDEX `capa_chave_escuro_unique` ON `capa` (`chave_escuro`);