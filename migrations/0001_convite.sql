CREATE TABLE `convite` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`criado_em` integer NOT NULL,
	`expira_em` integer NOT NULL,
	`usado_em` integer,
	`usado_por` text,
	FOREIGN KEY (`usado_por`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `convite_token_hash_unique` ON `convite` (`token_hash`);