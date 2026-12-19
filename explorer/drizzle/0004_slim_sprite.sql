CREATE TABLE `archive_embeddings` (
	`recordId` varchar(80) NOT NULL,
	`vec` text NOT NULL,
	`model` varchar(64) NOT NULL,
	`textHash` varchar(64) NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `archive_embeddings_recordId` PRIMARY KEY(`recordId`)
);
--> statement-breakpoint
CREATE TABLE `archive_transcripts` (
	`recordId` varchar(80) NOT NULL,
	`source` enum('catalog','aapb') NOT NULL,
	`text` mediumtext NOT NULL,
	`chars` bigint NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `archive_transcripts_recordId_source_pk` PRIMARY KEY(`recordId`,`source`)
);
