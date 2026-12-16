using System.Text.Json;
using BaseOrm;

namespace Uml4Agent.Api.Models;

/// <summary>
/// One UML document (the whole *.uml.json) stored as text. The JSON is the source of truth;
/// the server only validates the envelope (format / formatVersion / model / diagrams) and size.
/// </summary>
[Table("UmlDocuments")]
public class UmlDocumentRecord
{
    [Key]
    public int Id { get; set; }

    public string Name { get; set; } = "";

    public int FormatVersion { get; set; } = 1;

    /// <summary>Optimistic-concurrency counter; incremented on every successful update.</summary>
    public int Version { get; set; } = 1;

    public string Content { get; set; } = "{}";

    public DateTime CreatedAt { get; set; } = DateTime.UtcNow;

    public DateTime UpdatedAt { get; set; } = DateTime.UtcNow;
}

public record SaveDocumentRequest(string? Name, JsonElement Content, int? Version);

public record DocumentSummary(int Id, string Name, int FormatVersion, int Version, DateTime CreatedAt, DateTime UpdatedAt)
{
    public static DocumentSummary From(UmlDocumentRecord record) =>
        new(record.Id, record.Name, record.FormatVersion, record.Version, record.CreatedAt, record.UpdatedAt);
}

public record DocumentDetail(int Id, string Name, int FormatVersion, int Version, JsonElement Content, DateTime CreatedAt, DateTime UpdatedAt)
{
    public static DocumentDetail From(UmlDocumentRecord record)
    {
        using var document = JsonDocument.Parse(record.Content);
        return new DocumentDetail(
            record.Id,
            record.Name,
            record.FormatVersion,
            record.Version,
            document.RootElement.Clone(),
            record.CreatedAt,
            record.UpdatedAt);
    }
}

public record ApiError(string Error);
