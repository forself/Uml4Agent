using BaseOrm;
using Uml4Agent.Api.Models;

namespace Uml4Agent.Api.Data;

/// <summary>
/// BaseOrm-backed database (SQLite by default). Mirrors the AppDb pattern of the Bricks4Agent SPA template.
/// </summary>
public class AppDb : BaseDb
{
    public AppDb(string connectionString) : base(connectionString) { }

    public void EnsureCreated()
    {
        Execute("""
            CREATE TABLE IF NOT EXISTS UmlDocuments (
                Id INTEGER PRIMARY KEY AUTOINCREMENT,
                Name TEXT NOT NULL,
                FormatVersion INTEGER NOT NULL DEFAULT 1,
                Version INTEGER NOT NULL DEFAULT 1,
                Content TEXT NOT NULL,
                CreatedAt TEXT NOT NULL,
                UpdatedAt TEXT NOT NULL
            )
            """);

        Execute("""
            CREATE INDEX IF NOT EXISTS IX_UmlDocuments_UpdatedAt ON UmlDocuments(UpdatedAt)
            """);
    }

    public int CountDocuments()
    {
        return Scalar<int>("SELECT COUNT(*) FROM UmlDocuments");
    }

    /// <summary>Summaries only: Content is deliberately left out of the SELECT.</summary>
    public List<UmlDocumentRecord> ListDocuments()
    {
        return Query<UmlDocumentRecord>(
            "SELECT Id, Name, FormatVersion, Version, '{}' AS Content, CreatedAt, UpdatedAt FROM UmlDocuments ORDER BY UpdatedAt DESC");
    }

    public UmlDocumentRecord? GetDocument(int id)
    {
        return QueryFirst<UmlDocumentRecord>("SELECT * FROM UmlDocuments WHERE Id = @Id", new { Id = id });
    }

    public long CreateDocument(UmlDocumentRecord record)
    {
        return Insert(record);
    }

    public int UpdateDocument(UmlDocumentRecord record)
    {
        return Update(record);
    }

    public int DeleteDocument(int id)
    {
        return Delete<UmlDocumentRecord>(id);
    }
}
