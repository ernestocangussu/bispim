CREATE TABLE `membro` (
	`viagem_id` text NOT NULL,
	`user_id` text NOT NULL,
	`entrou_em` integer NOT NULL,
	`saiu_em` integer,
	PRIMARY KEY(`viagem_id`, `user_id`),
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `membro_user_id_idx` ON `membro` (`user_id`);--> statement-breakpoint
CREATE TABLE `viagem` (
	`id` text PRIMARY KEY NOT NULL,
	`nome` text NOT NULL,
	`data_inicio` text NOT NULL,
	`data_fim` text NOT NULL,
	`criador_id` text NOT NULL,
	`membros_convidam` integer DEFAULT true NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`criador_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `viagem_criador_id_idx` ON `viagem` (`criador_id`);--> statement-breakpoint
-- O drizzle-kit não gera o ON DELETE em ADD COLUMN: completado à mão.
ALTER TABLE `convite` ADD `viagem_id` text REFERENCES viagem(id) ON DELETE cascade;--> statement-breakpoint
ALTER TABLE `convite` ADD `criado_por` text REFERENCES user(id);--> statement-breakpoint
CREATE INDEX `convite_viagem_id_idx` ON `convite` (`viagem_id`);--> statement-breakpoint
CREATE INDEX `convite_usado_por_idx` ON `convite` (`usado_por`);--> statement-breakpoint
CREATE INDEX `convite_criado_por_idx` ON `convite` (`criado_por`);