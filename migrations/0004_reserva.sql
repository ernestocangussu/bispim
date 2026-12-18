-- IF NOT EXISTS à mão, hoje sem efeito: o teste da migração da F15 apaga estas tabelas antes de aplicá-las de novo.
-- Fica: tirá-lo mudaria a migração sem ganho.

CREATE TABLE IF NOT EXISTS `anexo` (
	`id` text PRIMARY KEY NOT NULL,
	`reserva_id` text NOT NULL,
	`viagem_id` text NOT NULL,
	`chave` text NOT NULL,
	`nome` text NOT NULL,
	`tipo` text NOT NULL,
	`tamanho` integer NOT NULL,
	`enviado_por` text NOT NULL,
	`criado_em` integer NOT NULL,
	FOREIGN KEY (`reserva_id`) REFERENCES `reserva`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`enviado_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `anexo_chave_unique` ON `anexo` (`chave`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `anexo_reserva_id_idx` ON `anexo` (`reserva_id`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `anexo_viagem_id_tamanho_idx` ON `anexo` (`viagem_id`,`tamanho`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `reserva` (
	`id` text PRIMARY KEY NOT NULL,
	`viagem_id` text NOT NULL,
	`criado_por` text NOT NULL,
	`tipo` text NOT NULL,
	`titulo` text NOT NULL,
	`inicio_local` text NOT NULL,
	`inicio_fuso` text NOT NULL,
	`inicio_utc` integer NOT NULL,
	`fim_local` text,
	`fim_fuso` text,
	`fim_utc` integer,
	`origem` text,
	`destino` text,
	`localizador` text,
	`detalhes` text,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`criado_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `reserva_viagem_inicio_idx` ON `reserva` (`viagem_id`,`inicio_utc`);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `reserva_criado_por_idx` ON `reserva` (`criado_por`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `reserva_pessoa` (
	`reserva_id` text NOT NULL,
	`user_id` text NOT NULL,
	PRIMARY KEY(`reserva_id`, `user_id`),
	FOREIGN KEY (`reserva_id`) REFERENCES `reserva`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `reserva_pessoa_user_id_idx` ON `reserva_pessoa` (`user_id`);