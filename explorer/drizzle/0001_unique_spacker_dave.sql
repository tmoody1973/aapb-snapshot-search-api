CREATE TABLE `archive_meta` (
	`key` varchar(64) NOT NULL,
	`value` text NOT NULL,
	CONSTRAINT `archive_meta_key` PRIMARY KEY(`key`)
);
--> statement-breakpoint
CREATE TABLE `archive_orgs` (
	`recordId` varchar(80) NOT NULL,
	`org` varchar(512) NOT NULL,
	`role` enum('producing','contributing') NOT NULL,
	CONSTRAINT `archive_orgs_recordId_org_role_pk` PRIMARY KEY(`recordId`,`org`,`role`)
);
--> statement-breakpoint
CREATE TABLE `archive_people` (
	`recordId` varchar(80) NOT NULL,
	`person` varchar(512) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `archive_records` (
	`id` varchar(80) NOT NULL,
	`datestamp` varchar(40),
	`title` varchar(512) NOT NULL,
	`description` text,
	`searchText` mediumtext,
	`date` varchar(64),
	`year` int,
	`mediaType` varchar(32),
	`assetType` varchar(32),
	`catalogUrl` varchar(1024),
	`thumbnailUrl` varchar(1024),
	`holdingInstitution` varchar(512),
	`source` varchar(64) NOT NULL DEFAULT 'aapb_oai',
	CONSTRAINT `archive_records_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `archive_states` (
	`recordId` varchar(80) NOT NULL,
	`state` varchar(64) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `archive_topics` (
	`recordId` varchar(80) NOT NULL,
	`topic` varchar(512) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_orgs_record` ON `archive_orgs` (`recordId`);--> statement-breakpoint
CREATE INDEX `idx_orgs_org` ON `archive_orgs` (`org`);--> statement-breakpoint
CREATE INDEX `idx_people_record` ON `archive_people` (`recordId`);--> statement-breakpoint
CREATE INDEX `idx_people_person` ON `archive_people` (`person`);--> statement-breakpoint
CREATE INDEX `idx_records_year` ON `archive_records` (`year`);--> statement-breakpoint
CREATE INDEX `idx_records_media` ON `archive_records` (`mediaType`);--> statement-breakpoint
CREATE INDEX `idx_states_record` ON `archive_states` (`recordId`);--> statement-breakpoint
CREATE INDEX `idx_states_state` ON `archive_states` (`state`);--> statement-breakpoint
CREATE INDEX `idx_topics_record` ON `archive_topics` (`recordId`);--> statement-breakpoint
CREATE INDEX `idx_topics_topic` ON `archive_topics` (`topic`);