CREATE TABLE `checklist_item` (
	`id` text PRIMARY KEY NOT NULL,
	`viagem_id` text NOT NULL,
	`criado_por` text NOT NULL,
	`alcance` text NOT NULL,
	`texto` text NOT NULL,
	`criado_em` integer NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`viagem_id`) REFERENCES `viagem`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`criado_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `checklist_item_viagem_idx` ON `checklist_item` (`viagem_id`,`criado_em`);--> statement-breakpoint
CREATE INDEX `checklist_item_criado_por_idx` ON `checklist_item` (`criado_por`);--> statement-breakpoint
CREATE TABLE `checklist_marca` (
	`item_id` text NOT NULL,
	`user_id` text NOT NULL,
	`em` integer NOT NULL,
	PRIMARY KEY(`item_id`, `user_id`),
	FOREIGN KEY (`item_id`) REFERENCES `checklist_item`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `checklist_marca_user_id_idx` ON `checklist_marca` (`user_id`);