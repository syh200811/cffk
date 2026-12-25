ALTER TABLE `order` ADD `buyerIpHash` text;--> statement-breakpoint
CREATE INDEX `order_buyerIpHash_status_idx` ON `order` (`buyerIpHash`,`status`);