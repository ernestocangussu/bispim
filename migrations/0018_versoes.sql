CREATE TABLE `gasto_versao` (
	`gasto_id` text NOT NULL,
	`rev` integer NOT NULL,
	`dados` text NOT NULL,
	`acao` text NOT NULL,
	`por` text NOT NULL,
	`em` integer NOT NULL,
	PRIMARY KEY(`gasto_id`, `rev`),
	FOREIGN KEY (`gasto_id`) REFERENCES `gasto`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
