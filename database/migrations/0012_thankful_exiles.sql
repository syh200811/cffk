CREATE TABLE `productImage` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`mimeType` text NOT NULL,
	`dataBase64` text NOT NULL,
	`byteSize` integer NOT NULL,
	`uploadedBy` text NOT NULL,
	`createdAt` integer NOT NULL,
	FOREIGN KEY (`uploadedBy`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE no action
);
