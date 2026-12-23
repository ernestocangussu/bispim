CREATE TABLE `ordem_dia` (
	`viagem_id` text NOT NULL,
	`dia` text NOT NULL,
	`itens` text NOT NULL,
	`rev` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	PRIMARY KEY(`viagem_id`, `dia`),
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade
);
