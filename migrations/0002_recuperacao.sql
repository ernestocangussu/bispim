CREATE TABLE `recuperacao` (
	`user_id` text NOT NULL,
	`tipo` text NOT NULL,
	`id` text NOT NULL,
	`codigo_hash` text NOT NULL,
	`criado_em` integer NOT NULL,
	`expira_em` integer,
	PRIMARY KEY(`user_id`, `tipo`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recuperacao_id_unique` ON `recuperacao` (`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `recuperacao_codigo_hash_unique` ON `recuperacao` (`codigo_hash`);--> statement-breakpoint
ALTER TABLE `user` ADD `recuperada_em` integer;