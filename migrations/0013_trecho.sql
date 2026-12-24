CREATE TABLE `trecho` (
	`viagem_id` text NOT NULL,
	`chave` text NOT NULL,
	`minutos` integer,
	`estado` text NOT NULL,
	`em` integer NOT NULL,
	PRIMARY KEY(`viagem_id`, `chave`),
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `uso_transitous` (
	`dia` text PRIMARY KEY NOT NULL,
	`pedidos` integer NOT NULL
);
