CREATE TABLE `lugar` (
	`id` text PRIMARY KEY NOT NULL,
	`viagem_id` text NOT NULL,
	`criado_por` text NOT NULL,
	`nome` text NOT NULL,
	`maps_link` text NOT NULL,
	`lat` real,
	`lng` real,
	`maps_lugar` text,
	`chave_maps` text NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`criado_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lugar_viagem_chave_idx` ON `lugar` (`viagem_id`,`chave_maps`);--> statement-breakpoint
CREATE INDEX `lugar_criado_por_idx` ON `lugar` (`criado_por`);--> statement-breakpoint
CREATE TABLE `lugar_dia` (
	`lugar_id` text NOT NULL,
	`dia` text NOT NULL,
	PRIMARY KEY(`lugar_id`, `dia`),
	FOREIGN KEY (`lugar_id`) REFERENCES `lugar`(`id`) ON UPDATE no action ON DELETE cascade
);
