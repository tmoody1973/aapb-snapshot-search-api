CREATE TABLE `archive_tags` (
	`recordId` varchar(80) NOT NULL,
	`kind` enum('genre','collection','series') NOT NULL,
	`value` varchar(512) NOT NULL,
	CONSTRAINT `archive_tags_recordId_kind_value_pk` PRIMARY KEY(`recordId`,`kind`,`value`)
);
--> statement-breakpoint
CREATE INDEX `idx_tags_record` ON `archive_tags` (`recordId`);--> statement-breakpoint
CREATE INDEX `idx_tags_kind_value` ON `archive_tags` (`kind`,`value`);