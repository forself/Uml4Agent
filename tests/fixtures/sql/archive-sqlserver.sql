-- Municipal archive (SQL Server flavour). Written for the tests of Uml4Agent.
USE [Archive]
GO
SET ANSI_NULLS ON
GO
CREATE TABLE [dbo].[Shelf](
	[Id] [int] IDENTITY(1,1) NOT NULL,
	[Label] [nvarchar](40) NOT NULL,
	[Floor] [tinyint] NULL,
 CONSTRAINT [PK_Shelf] PRIMARY KEY CLUSTERED ([Id] ASC) WITH (PAD_INDEX = OFF) ON [PRIMARY]
) ON [PRIMARY]
GO
CREATE TABLE [dbo].[Folder](
	[Id] [uniqueidentifier] NOT NULL DEFAULT (newid()),
	[ShelfId] [int] NULL,
	[Title] [nvarchar](max) NOT NULL,
	[FiledAt] [datetime2](7) NOT NULL CONSTRAINT [DF_Folder_FiledAt] DEFAULT (getdate()),
 CONSTRAINT [PK_Folder] PRIMARY KEY ([Id])
)
GO
ALTER TABLE [dbo].[Folder]  WITH CHECK ADD  CONSTRAINT [FK_Folder_Shelf] FOREIGN KEY([ShelfId])
REFERENCES [dbo].[Shelf] ([Id])
GO
ALTER TABLE [dbo].[Folder] CHECK CONSTRAINT [FK_Folder_Shelf]
GO
