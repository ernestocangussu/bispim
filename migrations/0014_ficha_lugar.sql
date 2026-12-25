ALTER TABLE `lugar` ADD `horario` text;--> statement-breakpoint
ALTER TABLE `lugar` ADD `ficha_em` integer;--> statement-breakpoint
ALTER TABLE `lugar` ADD `ficha_tentou_em` integer;--> statement-breakpoint
ALTER TABLE `lugar` ADD `ficha_tentativas` integer DEFAULT 0 NOT NULL;