CREATE TABLE `cotacao` (
	`dia` text PRIMARY KEY NOT NULL,
	`gbp_e6` integer NOT NULL,
	`brl_e6` integer NOT NULL,
	`taxa_dia` text NOT NULL,
	`lida_em` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `gasto` (
	`id` text PRIMARY KEY NOT NULL,
	`viagem_id` text NOT NULL,
	`criado_por` text NOT NULL,
	`pagador_id` text NOT NULL,
	`descricao` text NOT NULL,
	`dia` text NOT NULL,
	`moeda` text NOT NULL,
	`valor` integer NOT NULL,
	`moeda_total` text NOT NULL,
	`total` integer NOT NULL,
	`taxa_dia` text,
	`total_informado` integer DEFAULT false NOT NULL,
	`rev` integer NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	`excluido_em` integer,
	`excluido_por` text,
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`criado_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pagador_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`excluido_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `gasto_viagem_dia_idx` ON `gasto` (`viagem_id`,`dia`);--> statement-breakpoint
CREATE TABLE `gasto_parte` (
	`gasto_id` text NOT NULL,
	`user_id` text NOT NULL,
	`valor` integer NOT NULL,
	PRIMARY KEY(`gasto_id`, `user_id`),
	FOREIGN KEY (`gasto_id`) REFERENCES `gasto`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `viagem` ADD `moeda_gastos` text;