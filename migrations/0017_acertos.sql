CREATE TABLE `acerto` (
	`id` text PRIMARY KEY NOT NULL,
	`viagem_id` text NOT NULL,
	`de` text NOT NULL,
	`para` text NOT NULL,
	`moeda` text NOT NULL,
	`valor` integer NOT NULL,
	`dia` text NOT NULL,
	`criado_por` text NOT NULL,
	`criado_em` integer NOT NULL,
	`cancelado_em` integer,
	`cancelado_por` text,
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`de`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`para`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`criado_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cancelado_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `acerto_viagem_id_idx` ON `acerto` (`viagem_id`);