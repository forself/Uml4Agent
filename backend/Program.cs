using System.Text.Json;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.FileProviders;
using Uml4Agent.Api.Data;
using Uml4Agent.Api.Models;

// Uml4Agent backend — .NET 10 Minimal API + BaseOrm + SQLite (default).
// Responsibilities: store/retrieve whole UML JSON documents, serve the frontend from the same origin
// (strict CSP connect-src 'self'). No authentication in v1 (local tool); see docs/PLAN.md §8.5.

const int MaxContentBytes = 4 * 1024 * 1024;

var builder = WebApplication.CreateBuilder(args);

builder.Services.ConfigureHttpJsonOptions(options =>
{
    options.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase;
    options.SerializerOptions.PropertyNameCaseInsensitive = true;
});

var connectionString = builder.Configuration.GetConnectionString("DefaultConnection") ?? "Data Source=App_Data/uml4agent.db";
connectionString = EnsureSqliteDirectory(connectionString, builder.Environment.ContentRootPath);
var db = new AppDb(connectionString);
db.EnsureCreated();
builder.Services.AddSingleton(db);

var app = builder.Build();

// ── Frontend (single origin) ────────────────────────────────────────────────────────────────
var configuredRoot = builder.Configuration["Frontend:ProjectRoot"];
var projectRoot = Path.GetFullPath(string.IsNullOrWhiteSpace(configuredRoot)
    ? Path.Combine(builder.Environment.ContentRootPath, "..")
    : configuredRoot);
foreach (var folder in new[] { "src", "lib", "docs" })
{
    MapStaticFolder(app, projectRoot, folder);
}
app.MapGet("/", () => Results.Redirect("/src/frontend/index.html"));

// ── Health ──────────────────────────────────────────────────────────────────────────────────
app.MapGet("/health", (AppDb database) => Results.Ok(new
{
    status = "ok",
    documents = database.CountDocuments(),
    utc = DateTime.UtcNow
}));

// ── Documents API ───────────────────────────────────────────────────────────────────────────
var documents = app.MapGroup("/api/documents");

documents.MapGet("/", (AppDb database) =>
    Results.Ok(database.ListDocuments().Select(DocumentSummary.From)));

documents.MapGet("/{id:int}", (int id, AppDb database) =>
{
    var record = database.GetDocument(id);
    return record is null ? Results.NotFound() : Results.Ok(DocumentDetail.From(record));
});

documents.MapPost("/", (SaveDocumentRequest request, AppDb database) =>
{
    var validation = ValidateContent(request.Content, out var contentText, out var formatVersion, out var metaName);
    if (validation is not null)
    {
        return Results.BadRequest(new ApiError(validation));
    }

    var now = DateTime.UtcNow;
    var record = new UmlDocumentRecord
    {
        Name = ResolveName(request.Name, metaName),
        FormatVersion = formatVersion,
        Version = 1,
        Content = contentText,
        CreatedAt = now,
        UpdatedAt = now
    };
    record.Id = (int)database.CreateDocument(record);
    return Results.Created($"/api/documents/{record.Id}", DocumentDetail.From(record));
});

documents.MapPut("/{id:int}", (int id, SaveDocumentRequest request, AppDb database) =>
{
    var record = database.GetDocument(id);
    if (record is null)
    {
        return Results.NotFound();
    }

    if (request.Version is int expected && expected != record.Version)
    {
        return Results.Conflict(new ApiError($"Document version is {record.Version}, request expected {expected}."));
    }

    var validation = ValidateContent(request.Content, out var contentText, out var formatVersion, out var metaName);
    if (validation is not null)
    {
        return Results.BadRequest(new ApiError(validation));
    }

    record.Name = ResolveName(request.Name, metaName, record.Name);
    record.FormatVersion = formatVersion;
    record.Content = contentText;
    record.Version += 1;
    record.UpdatedAt = DateTime.UtcNow;
    database.UpdateDocument(record);
    return Results.Ok(DocumentDetail.From(record));
});

documents.MapDelete("/{id:int}", (int id, AppDb database) =>
    database.DeleteDocument(id) > 0 ? Results.NoContent() : Results.NotFound());

app.Run();

// ── Helpers ─────────────────────────────────────────────────────────────────────────────────

/// Validates the JSON envelope of a UML document. Returns an error message or null when valid.
static string? ValidateContent(JsonElement content, out string contentText, out int formatVersion, out string? metaName)
{
    contentText = "";
    formatVersion = 0;
    metaName = null;

    if (content.ValueKind != JsonValueKind.Object)
    {
        return "content must be a JSON object.";
    }
    // "umlmaker" is the format id of the product's former name: such documents are still accepted
    if (!content.TryGetProperty("format", out var format) || format.ValueKind != JsonValueKind.String || format.GetString() is not ("uml4agent" or "umlmaker"))
    {
        return "content.format must be \"uml4agent\".";
    }
    if (!content.TryGetProperty("formatVersion", out var version) || version.ValueKind != JsonValueKind.Number || !version.TryGetInt32(out formatVersion) || formatVersion < 1)
    {
        return "content.formatVersion must be a positive integer.";
    }
    if (!content.TryGetProperty("model", out var model) || model.ValueKind != JsonValueKind.Object)
    {
        return "content.model must be an object.";
    }
    if (!content.TryGetProperty("diagrams", out var diagrams) || diagrams.ValueKind != JsonValueKind.Array)
    {
        return "content.diagrams must be an array.";
    }

    contentText = content.GetRawText();
    if (System.Text.Encoding.UTF8.GetByteCount(contentText) > MaxContentBytes)
    {
        return $"content exceeds {MaxContentBytes / (1024 * 1024)} MB.";
    }

    if (content.TryGetProperty("meta", out var meta) && meta.ValueKind == JsonValueKind.Object
        && meta.TryGetProperty("name", out var name) && name.ValueKind == JsonValueKind.String)
    {
        metaName = name.GetString();
    }
    return null;
}

static string ResolveName(string? requested, string? metaName, string? current = null)
{
    foreach (var candidate in new[] { requested, metaName, current })
    {
        if (!string.IsNullOrWhiteSpace(candidate))
        {
            return candidate.Trim().Length > 200 ? candidate.Trim()[..200] : candidate.Trim();
        }
    }
    return "Untitled";
}

/// Makes a relative SQLite path absolute (relative to the backend content root) and creates its folder.
static string EnsureSqliteDirectory(string connectionString, string contentRoot)
{
    var csb = new SqliteConnectionStringBuilder(connectionString);
    var dataSource = csb.DataSource;
    if (string.IsNullOrWhiteSpace(dataSource) || dataSource == ":memory:")
    {
        return connectionString;
    }
    if (!Path.IsPathRooted(dataSource))
    {
        dataSource = Path.GetFullPath(Path.Combine(contentRoot, dataSource));
    }
    var directory = Path.GetDirectoryName(dataSource);
    if (!string.IsNullOrEmpty(directory))
    {
        Directory.CreateDirectory(directory);
        // The database of the product's former name is carried over: the file is renamed (nothing is copied or
        // overwritten), together with the journal files SQLite keeps beside it.
        var former = Path.Combine(directory, "umlmaker.db");
        if (Path.GetFileName(dataSource) == "uml4agent.db" && !File.Exists(dataSource) && File.Exists(former))
        {
            File.Move(former, dataSource);
            foreach (var suffix in new[] { "-wal", "-shm", "-journal" })
            {
                if (File.Exists(former + suffix) && !File.Exists(dataSource + suffix))
                {
                    File.Move(former + suffix, dataSource + suffix);
                }
            }
        }
    }
    csb.DataSource = dataSource;
    return csb.ToString();
}

static void MapStaticFolder(WebApplication app, string projectRoot, string folder)
{
    var physical = Path.Combine(projectRoot, folder);
    if (!Directory.Exists(physical))
    {
        return;
    }
    app.UseStaticFiles(new StaticFileOptions
    {
        FileProvider = new PhysicalFileProvider(physical),
        RequestPath = "/" + folder,
        ServeUnknownFileTypes = false
    });
}
