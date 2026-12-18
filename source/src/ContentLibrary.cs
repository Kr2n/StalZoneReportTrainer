using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace ReportTrainer;

public sealed class JsonStore
{
    public string Read(string path, List<string> warnings)
    {
        try
        {
            if (!File.Exists(path)) return null;
            var text = File.ReadAllText(path, Encoding.UTF8);
            if (string.IsNullOrWhiteSpace(text)) return null;
            using var _ = JsonDocument.Parse(text);
            return text;
        }
        catch (Exception exception)
        {
            warnings?.Add($"Файл {Path.GetFileName(path)} повреждён и был переименован: {exception.Message}");
            try
            {
                var broken = path + ".corrupt-" + DateTime.Now.ToString("yyyyMMdd-HHmmss");
                File.Move(path, broken, true);
            }
            catch { /* ignore */ }
            return null;
        }
    }

    public void Write(string path, string json)
    {
        using var _ = JsonDocument.Parse(json);
        var directory = Path.GetDirectoryName(path);
        if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
        var temp = path + ".tmp";
        File.WriteAllText(temp, json, new UTF8Encoding(false));
        if (File.Exists(path))
        {
            try
            {
                File.Replace(temp, path, null, true);
            }
            catch (Exception)
            {
                File.Copy(temp, path, true);
                File.Delete(temp);
            }
        }
        else
        {
            File.Move(temp, path);
        }
    }
}

public sealed class OpponentEntry
{
    public string Id { get; init; }
    public string FileName { get; init; }
    public string SourcePath { get; init; }
    public string Toml { get; init; }
    public string AvatarUrl { get; init; }
    public string CacheDir { get; init; }
    public bool IsZip { get; init; }
}

public sealed class SoundpackEntry
{
    public string Id { get; init; }
    public string Directory { get; init; }
    public string Toml { get; init; }
    public Dictionary<string, string> Files { get; init; }
}

/// <summary>
/// Scans the portable folders next to the executable, imports ZIP archives and
/// produces the JSON payload consumed by web/app.js.
/// </summary>
public sealed class ContentLibrary
{
    private static readonly string[] ImageExtensions = { ".png", ".jpg", ".jpeg", ".bmp", ".webp", ".gif", ".avif", ".webm", ".mp4", ".m4v", ".ogv" };
    private static readonly string[] AudioExtensions = { ".opus", ".ogg", ".oga", ".mp3", ".wav", ".m4a" };

    private static readonly Dictionary<string, string> CatalogFiles = new(StringComparer.OrdinalIgnoreCase)
    {
        ["weapons.toml"] = "weapons",
        ["suits.toml"] = "suits",
        ["containers.toml"] = "containers",
        ["names.toml"] = "names",
        ["factions.toml"] = "factions",
        ["buffs.toml"] = "buffs",
        ["avatars.toml"] = "avatars",
        ["report_reasons.toml"] = "reasons",
        ["mainmenu_text.toml"] = "taglines",
        ["taglines.toml"] = "taglinesLegacy",
        ["theme.toml"] = "theme",
        ["ui_layout.toml"] = "uiLayout"
    };

    private readonly AppPaths _paths;
    private readonly Logger _log;
    private readonly JsonStore _store = new();
    private Dictionary<string, OpponentEntry> _opponentIndex = new(StringComparer.Ordinal);
    private Dictionary<string, SoundpackEntry> _soundpackIndex = new(StringComparer.OrdinalIgnoreCase);

    public ContentLibrary(AppPaths paths, Logger log)
    {
        _paths = paths;
        _log = log;
    }

    public AppPaths Paths => _paths;
    public JsonStore Store => _store;

    // --- defaults ------------------------------------------------------------

    public void EnsureDefaults()
    {
        _paths.EnsureDirectories();

        if (!EnumerateDataFiles().Any())
        {
            TryExtractDefaultZip("defaults/default_data.zip", _paths.DataWriteDir, "стартовые данные");
        }

        if (!File.Exists(_paths.StandardPoolsFile))
        {
            TryExtractDefaultFile("defaults/default_standard_pools.toml", _paths.StandardPoolsFile);
        }

        // Avatars are regular files in UserData/Content/Avatars shipped with the archive:
        // there is no embedded avatar reserve.
        if (!EnumerateWallpaperFiles().Any())
        {
            TryExtractDefaultFile("defaults/default_wallpaper.png", Path.Combine(_paths.WallpaperWriteDir, "default_wallpaper.png"));
        }

        var hasDefaultPack = File.Exists(Path.Combine(_paths.SoundpackContentDir, "Default", "soundpack.toml"));
        if (!hasDefaultPack)
        {
            TryExtractDefaultZip("defaults/default_soundpack.zip", Path.Combine(_paths.SoundpackContentDir, "Default"), "стандартный пак звуков");
        }
    }

    private bool TryExtractDefaultFile(string resource, string target)
    {
        try
        {
            if (!EmbeddedAssets.Exists(resource)) return false;
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            File.WriteAllBytes(target, EmbeddedAssets.ReadAllBytes(resource));
            return true;
        }
        catch (Exception exception)
        {
            _log.Warn("Не удалось распаковать " + resource + ": " + exception.Message);
            return false;
        }
    }

    private void TryExtractDefaultZip(string resource, string targetDir, string description)
    {
        try
        {
            if (!EmbeddedAssets.Exists(resource)) return;
            EmbeddedAssets.ExtractZipToDirectory(resource, targetDir);
            _log.Info("Распакованы " + description + " в " + targetDir);
        }
        catch (Exception exception)
        {
            _log.Warn("Не удалось распаковать " + description + ": " + exception.Message);
        }
    }

    private IEnumerable<string> EnumerateDataFiles()
    {
        foreach (var dir in _paths.DataDirs.Where(Directory.Exists))
        {
            foreach (var file in Directory.EnumerateFiles(dir, "*.toml", SearchOption.TopDirectoryOnly))
            {
                yield return file;
            }
        }
    }

    private IEnumerable<string> EnumerateAvatarFiles()
    {
        foreach (var dir in _paths.AvatarDirs.Where(Directory.Exists))
        {
            foreach (var file in Directory.EnumerateFiles(dir, "*", SearchOption.TopDirectoryOnly))
            {
                if (IsImage(file)) yield return file;
            }
        }
    }

    private IEnumerable<string> EnumerateWallpaperFiles()
    {
        foreach (var dir in _paths.WallpaperDirs.Where(Directory.Exists))
        {
            foreach (var file in Directory.EnumerateFiles(dir, "*", SearchOption.TopDirectoryOnly))
            {
                if (IsImage(file)) yield return file;
            }
        }
    }

    // --- urls ----------------------------------------------------------------

    private string UrlForPath(string fullPath)
    {
        if (string.IsNullOrWhiteSpace(fullPath) || !File.Exists(fullPath)) return string.Empty;
        if (AppPaths.IsUnder(fullPath, _paths.ContentDir))
        {
            return "/files/" + AppPaths.RelativeUrlPath(_paths.ContentDir, fullPath);
        }
        if (AppPaths.IsUnder(fullPath, _paths.UserDir))
        {
            return "/user/" + AppPaths.RelativeUrlPath(_paths.UserDir, fullPath);
        }
        return string.Empty;
    }

    private static bool IsImage(string path)
    {
        return ImageExtensions.Contains(Path.GetExtension(path).ToLowerInvariant());
    }

    private static string ImageMimeType(string path)
    {
        return Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".jpg" or ".jpeg" => "image/jpeg",
            ".bmp" => "image/bmp",
            ".webp" => "image/webp",
            ".gif" => "image/gif",
            ".avif" => "image/avif",
            ".webm" => "video/webm",
            ".mp4" or ".m4v" => "video/mp4",
            ".ogv" => "video/ogg",
            _ => "image/png"
        };
    }

    private static bool IsAudio(string path)
    {
        return AudioExtensions.Contains(Path.GetExtension(path).ToLowerInvariant());
    }

    // --- catalogs ------------------------------------------------------------

    private Dictionary<string, string> ReadCatalogs(List<string> warnings)
    {
        var files = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var dir in _paths.DataDirs.Where(Directory.Exists))
        {
            foreach (var path in Directory.EnumerateFiles(dir, "*.toml", SearchOption.TopDirectoryOnly).OrderBy(p => p, StringComparer.OrdinalIgnoreCase))
            {
                var name = Path.GetFileName(path);
                if (!CatalogFiles.TryGetValue(name, out var key)) continue;
                if (files.ContainsKey(key)) continue;
                try
                {
                    var text = File.ReadAllText(path, Encoding.UTF8);
                    if (text.Length > 2 * 1024 * 1024)
                    {
                        warnings.Add("Файл " + name + " слишком большой и был пропущен");
                        continue;
                    }
                    files[key] = text;
                }
                catch (Exception exception)
                {
                    warnings.Add("Не удалось прочитать " + name + ": " + exception.Message);
                }
            }
        }

        if (!files.ContainsKey("weapons") && !files.ContainsKey("reasons"))
        {
            warnings.Add("Каталоги data/*.toml не найдены — используются встроенные значения.");
        }
        return files;
    }

    private Dictionary<string, string> ScanAvatars()
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var dir in _paths.AvatarDirs.Where(Directory.Exists))
        {
            foreach (var file in Directory.EnumerateFiles(dir, "*", SearchOption.TopDirectoryOnly).OrderBy(f => f, StringComparer.OrdinalIgnoreCase))
            {
                if (!IsImage(file)) continue;
                var url = UrlForPath(file);
                if (string.IsNullOrEmpty(url)) continue;
                var name = Path.GetFileName(file);
                if (!map.ContainsKey(name)) map[name] = url;
                var lower = name.ToLowerInvariant();
                if (!map.ContainsKey(lower)) map[lower] = url;
            }
        }
        return map;
    }

    private static string ResolveDefaultAvatar(Dictionary<string, string> avatars)
    {
        foreach (var pair in avatars)
        {
            if (!string.IsNullOrEmpty(pair.Value)) return pair.Value;
        }
        return string.Empty;
    }

    private string FindFallbackAvatarFile()
    {
        if (!Directory.Exists(_paths.AvatarWriteDir)) return null;
        return Directory.EnumerateFiles(_paths.AvatarWriteDir, "*", SearchOption.TopDirectoryOnly)
            .Where(IsImage)
            .OrderBy(f => f, StringComparer.OrdinalIgnoreCase)
            .FirstOrDefault();
    }

    private List<Dictionary<string, object>> ScanWallpapers()
    {
        var list = new List<Dictionary<string, object>>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var file in EnumerateWallpaperFiles().OrderBy(f => f, StringComparer.OrdinalIgnoreCase))
        {
            var url = UrlForPath(file);
            if (string.IsNullOrEmpty(url) || !seen.Add(url)) continue;
            list.Add(new Dictionary<string, object>
            {
                ["id"] = url,
                ["url"] = url,
                ["name"] = Path.GetFileName(file),
                ["custom"] = !Path.GetFileName(file).StartsWith("default_wallpaper", StringComparison.OrdinalIgnoreCase)
            });
        }
        return list;
    }

    public (bool ok, string message, string id, Dictionary<string, object> bootstrap) SaveWallpaper(string fileName, byte[] bytes)
    {
        try
        {
            if (bytes == null || bytes.Length == 0) return (false, "Файл обоев пуст", null, null);
            if (bytes.Length > 120 * 1024 * 1024) return (false, "Файл обоев слишком большой (максимум 120 МБ)", null, null);
            var original = Path.GetFileName(fileName ?? string.Empty);
            var extension = Path.GetExtension(original).ToLowerInvariant();
            if (!ImageExtensions.Contains(extension)) extension = ".png";
            var baseName = SanitizeFileName(Path.GetFileNameWithoutExtension(original), "wallpaper");
            Directory.CreateDirectory(_paths.WallpaperUserDir);
            var target = Path.Combine(_paths.WallpaperUserDir, baseName + extension);
            var counter = 2;
            while (File.Exists(target))
            {
                target = Path.Combine(_paths.WallpaperUserDir, baseName + "-" + counter + extension);
                counter++;
            }
            File.WriteAllBytes(target, bytes);
            var url = UrlForPath(target);
            _log.Info("Добавлены обои " + target);
            return (true, "Обои добавлены", url, BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "SaveWallpaper");
            return (false, "Не удалось сохранить обои: " + exception.Message, null, null);
        }
    }

    public (bool ok, string message, Dictionary<string, object> bootstrap) DeleteWallpaper(string id)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(id)) return (false, "Не указаны обои", null);
            var relative = id.Trim();
            if (Uri.TryCreate(relative, UriKind.Absolute, out var uri)) relative = uri.AbsolutePath;
            string root;
            if (relative.StartsWith("/files/", StringComparison.OrdinalIgnoreCase))
            {
                relative = relative.Substring("/files/".Length);
                root = _paths.ContentDir;
            }
            else if (relative.StartsWith("/custom/", StringComparison.OrdinalIgnoreCase))
            {
                // Legacy URL from the two-folder layout.
                relative = relative.Substring("/custom/".Length);
                root = _paths.ContentDir;
            }
            else if (relative.StartsWith("/user/", StringComparison.OrdinalIgnoreCase))
            {
                relative = relative.Substring("/user/".Length);
                root = _paths.UserDir;
            }
            else
            {
                return (false, "Можно удалять только свои обои из UserData/Content/Wallpapers", null);
            }
            var target = Path.GetFullPath(Path.Combine(root, Uri.UnescapeDataString(relative).Replace('/', Path.DirectorySeparatorChar)));
            if (!AppPaths.IsUnder(target, _paths.WallpaperWriteDir)) return (false, "Файл находится вне папки обоев", null);
            if (Path.GetFileName(target).StartsWith("default_wallpaper", StringComparison.OrdinalIgnoreCase)) {
                return (false, "Стандартные обои удалить нельзя", null);
            }
            if (!File.Exists(target)) return (false, "Файл обоев не найден", null);
            File.Delete(target);
            _log.Info("Удалены обои " + target);
            return (true, "Обои удалены", BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "DeleteWallpaper");
            return (false, "Не удалось удалить обои: " + exception.Message, null);
        }
    }

    // --- opponents -----------------------------------------------------------

    private (List<Dictionary<string, object>> list, Dictionary<string, OpponentEntry> index) ScanOpponents(
        Dictionary<string, string> avatars, string defaultAvatarUrl, List<string> warnings)
    {
        var list = new List<Dictionary<string, object>>();
        var index = new Dictionary<string, OpponentEntry>(StringComparer.Ordinal);
        var seen = new HashSet<string>(StringComparer.Ordinal);

        foreach (var dir in _paths.OpponentDirs.Where(Directory.Exists))
        {
            foreach (var path in Directory.EnumerateFiles(dir, "*", SearchOption.TopDirectoryOnly).OrderBy(p => p, StringComparer.OrdinalIgnoreCase))
            {
                var ext = Path.GetExtension(path).ToLowerInvariant();
                if (ext != ".zip" && ext != ".toml") continue;
                try
                {
                    var id = BuildOpponentId(path);
                    if (!seen.Add(id)) continue;
                    var isZip = ext == ".zip";
                    var toml = isZip ? ReadOpponentTomlFromZip(path) : File.ReadAllText(path, Encoding.UTF8);
                    if (string.IsNullOrWhiteSpace(toml))
                    {
                        warnings.Add("В " + Path.GetFileName(path) + " не найден opponent.toml");
                        continue;
                    }
                    var avatarPath = ExtractAvatarImagePath(toml);
                    var avatarUrl = ResolveOpponentAvatar(avatarPath, path, isZip, id, avatars, warnings);
                    if (string.IsNullOrEmpty(avatarUrl)) avatarUrl = defaultAvatarUrl;

                    var entry = new OpponentEntry
                    {
                        Id = id,
                        FileName = Path.GetFileName(path),
                        SourcePath = path,
                        Toml = toml,
                        AvatarUrl = avatarUrl,
                        CacheDir = Path.Combine(_paths.OpponentAvatarCacheDir, id),
                        IsZip = isZip
                    };
                    index[id] = entry;
                    list.Add(new Dictionary<string, object>
                    {
                        ["id"] = entry.Id,
                        ["file"] = entry.FileName,
                        ["toml"] = entry.Toml,
                        ["avatarUrl"] = entry.AvatarUrl
                    });
                }
                catch (Exception exception)
                {
                    warnings.Add("Ошибка чтения противника " + Path.GetFileName(path) + ": " + exception.Message);
                    _log.Warn("Opponent scan failed: " + path + " -> " + exception);
                }
            }
        }
        return (list, index);
    }

    private string ResolveOpponentAvatar(string avatarPath, string sourcePath, bool isZip, string id,
        Dictionary<string, string> avatars, List<string> warnings)
    {
        if (string.IsNullOrWhiteSpace(avatarPath)) return string.Empty;
        var fileName = Path.GetFileName(avatarPath.Replace('\\', '/'));
        if (string.IsNullOrEmpty(fileName)) return string.Empty;

        if (isZip)
        {
            try
            {
                using var archive = ZipFile.OpenRead(sourcePath);
                var entry = FindZipEntry(archive, avatarPath) ?? FindZipEntry(archive, fileName);
                if (entry != null && IsImage(entry.Name))
                {
                    if (entry.Length > 60 * 1024 * 1024)
                    {
                        warnings.Add("Аватар " + fileName + " слишком большой");
                        return string.Empty;
                    }
                    using var input = entry.Open();
                    using var memory = new MemoryStream();
                    input.CopyTo(memory);
                    var mime = ImageMimeType(entry.Name);
                    return "data:" + mime + ";base64," + Convert.ToBase64String(memory.ToArray());
                }
            }
            catch (Exception exception)
            {
                warnings.Add("Не удалось прочитать аватар из " + Path.GetFileName(sourcePath) + ": " + exception.Message);
            }
        }

        if (avatars.TryGetValue(fileName, out var mapped)) return mapped;

        var candidates = new List<string>();
        if (!isZip)
        {
            var baseDir = Path.GetDirectoryName(sourcePath) ?? _paths.BaseDir;
            candidates.Add(Path.Combine(baseDir, avatarPath.Replace('/', '\\')));
        }
        candidates.Add(Path.Combine(_paths.BaseDir, avatarPath.Replace('/', '\\')));
        candidates.Add(Path.Combine(_paths.ContentDir, avatarPath.Replace('/', '\\')));
        foreach (var candidate in candidates)
        {
            if (File.Exists(candidate) && IsImage(candidate))
            {
                var url = UrlForPath(candidate);
                if (!string.IsNullOrEmpty(url)) return url;
            }
        }
        return string.Empty;
    }

    private static ZipArchiveEntry FindZipEntry(ZipArchive archive, string path)
    {
        var normalized = path.Replace('\\', '/').TrimStart('/');
        var basename = Path.GetFileName(normalized);
        foreach (var entry in archive.Entries)
        {
            if (string.Equals(entry.FullName.Replace('\\', '/'), normalized, StringComparison.OrdinalIgnoreCase)) return entry;
        }
        foreach (var entry in archive.Entries)
        {
            if (string.Equals(Path.GetFileName(entry.FullName), basename, StringComparison.OrdinalIgnoreCase)) return entry;
        }
        return null;
    }

    private static string ReadOpponentTomlFromZip(string path)
    {
        using var archive = ZipFile.OpenRead(path);
        var entries = archive.Entries.Where(e => e.Name.EndsWith(".toml", StringComparison.OrdinalIgnoreCase)).ToList();
        var preferred = entries.FirstOrDefault(e => string.Equals(e.Name, "opponent.toml", StringComparison.OrdinalIgnoreCase))
                        ?? entries.FirstOrDefault(e => !e.FullName.Contains('/'))
                        ?? entries.FirstOrDefault();
        if (preferred == null) return null;
        using var reader = new StreamReader(preferred.Open(), Encoding.UTF8, true);
        return reader.ReadToEnd();
    }

    private static string ExtractAvatarImagePath(string toml)
    {
        if (string.IsNullOrEmpty(toml)) return string.Empty;
        var match = Regex.Match(toml, "^\\s*avatar_image\\s*=\\s*\"((?:[^\"\\\\]|\\\\.)*)\"", RegexOptions.Multiline);
        if (!match.Success) return string.Empty;
        return Regex.Unescape(match.Groups[1].Value);
    }

    private static string BuildOpponentId(string path)
    {
        var name = Path.GetFileNameWithoutExtension(path);
        var hash = Convert.ToHexString(System.Security.Cryptography.SHA1.HashData(Encoding.UTF8.GetBytes(Path.GetFullPath(path)))).Substring(0, 8).ToLowerInvariant();
        return SanitizeFileName(name, "opponent") + "-" + hash;
    }

    // --- sound packs ---------------------------------------------------------

    private List<Dictionary<string, object>> ScanSoundpacks(List<string> warnings)
    {
        var list = new List<Dictionary<string, object>>();
        var index = new Dictionary<string, SoundpackEntry>(StringComparer.OrdinalIgnoreCase);
        foreach (var root in _paths.SoundpackDirs.Where(Directory.Exists))
        {
            foreach (var dir in Directory.EnumerateDirectories(root).OrderBy(d => d, StringComparer.OrdinalIgnoreCase))
            {
                try
                {
                    var tomlPath = FindSoundpackToml(dir);
                    if (tomlPath == null) continue;
                    var id = Path.GetFileName(dir);
                    var unique = id;
                    var counter = 2;
                    while (index.ContainsKey(unique))
                    {
                        unique = id + "-" + counter;
                        counter++;
                    }
                    var files = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var file in Directory.EnumerateFiles(dir, "*", SearchOption.TopDirectoryOnly))
                    {
                        var name = Path.GetFileName(file);
                        if (name.EndsWith(".toml", StringComparison.OrdinalIgnoreCase)) continue;
                        var url = UrlForPath(file);
                        if (!string.IsNullOrEmpty(url)) files[name] = url;
                    }
                    var entry = new SoundpackEntry
                    {
                        Id = unique,
                        Directory = dir,
                        Toml = File.ReadAllText(tomlPath, Encoding.UTF8),
                        Files = files
                    };
                    index[unique] = entry;
                    list.Add(new Dictionary<string, object>
                    {
                        ["id"] = entry.Id,
                        ["name"] = id,
                        ["toml"] = entry.Toml,
                        ["files"] = entry.Files
                    });
                }
                catch (Exception exception)
                {
                    warnings.Add("Пак звуков " + Path.GetFileName(dir) + " пропущен: " + exception.Message);
                }
            }
        }
        _soundpackIndex = index;
        return list;
    }

    private static string FindSoundpackToml(string dir)
    {
        var preferred = Path.Combine(dir, "soundpack.toml");
        if (File.Exists(preferred)) return preferred;
        return Directory.EnumerateFiles(dir, "*.toml", SearchOption.TopDirectoryOnly).OrderBy(f => f, StringComparer.OrdinalIgnoreCase).FirstOrDefault();
    }

    // --- bootstrap -----------------------------------------------------------

    public Dictionary<string, object> BuildBootstrap()
    {
        EnsureDefaults();
        var warnings = new List<string>();
        var files = ReadCatalogs(warnings);
        var avatars = ScanAvatars();
        var defaultAvatarUrl = ResolveDefaultAvatar(avatars);
        var wallpapers = ScanWallpapers();
        var (opponents, opponentIndex) = ScanOpponents(avatars, defaultAvatarUrl, warnings);
        _opponentIndex = opponentIndex;
        var soundPacks = ScanSoundpacks(warnings);

        var settingsText = _store.Read(_paths.SettingsFile, warnings);
        var profileText = _store.Read(_paths.ProfileFile, warnings);
        var standardPoolsText = string.Empty;
        try
        {
            if (File.Exists(_paths.StandardPoolsFile))
            {
                standardPoolsText = File.ReadAllText(_paths.StandardPoolsFile, Encoding.UTF8);
                if (standardPoolsText.Length > 4 * 1024 * 1024)
                {
                    warnings.Add("standard_pools.toml слишком большой и был пропущен");
                    standardPoolsText = string.Empty;
                }
            }
        }
        catch (Exception exception)
        {
            warnings.Add("Не удалось прочитать standard_pools.toml: " + exception.Message);
        }

        var payload = new Dictionary<string, object>
        {
            ["appVersion"] = "1.0",
            ["isNative"] = true,
            ["baseDir"] = _paths.BaseDir,
            ["userDir"] = _paths.UserDir,
            ["paths"] = new Dictionary<string, object>
            {
                ["base"] = _paths.BaseDir,
                ["user"] = _paths.UserDir,
                ["content"] = _paths.ContentDir,
                ["cache"] = _paths.CacheDir,
                ["data"] = _paths.DataWriteDir,
                ["wallpapers"] = _paths.WallpaperWriteDir,
                ["avatars"] = _paths.AvatarWriteDir,
                ["opponents"] = _paths.OpponentWriteDir,
                ["soundpacks"] = _paths.SoundpackWriteDir
            },
            ["files"] = files,
            ["avatars"] = avatars,
            ["defaultAvatarUrl"] = defaultAvatarUrl,
            ["wallpapers"] = wallpapers,
            ["customOpponents"] = opponents,
            ["soundPacks"] = soundPacks,
            ["standardPools"] = standardPoolsText,
            ["settings"] = ParseJsonElement(settingsText),
            ["profile"] = ParseJsonElement(profileText),
            ["warnings"] = warnings
        };
        return payload;
    }

    private static object ParseJsonElement(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        try
        {
            return JsonSerializer.Deserialize<JsonElement>(text);
        }
        catch
        {
            return null;
        }
    }

    // --- imports -------------------------------------------------------------

    public (bool ok, string message, Dictionary<string, object> bootstrap) ImportDataZip(string fileName, byte[] bytes)
    {
        if (bytes == null || bytes.Length == 0) return (false, "Архив пуст", null);
        if (bytes.Length > 200 * 1024 * 1024) return (false, "Архив слишком большой (максимум 200 МБ)", null);
        try
        {
            using var archive = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
            var tomlCount = 0;
            var wallpaperCount = 0;
            var avatarCount = 0;
            var opponentCount = 0;

            foreach (var entry in archive.Entries)
            {
                if (string.IsNullOrEmpty(entry.Name)) continue;
                var full = entry.FullName.Replace('\\', '/');
                if (full.StartsWith("__MACOSX", StringComparison.OrdinalIgnoreCase)) continue;
                var name = Path.GetFileName(full);
                if (string.IsNullOrEmpty(name) || name.StartsWith(".")) continue;
                if (entry.Length > 25 * 1024 * 1024) continue;
                var lower = full.ToLowerInvariant();

                if (name.EndsWith(".toml", StringComparison.OrdinalIgnoreCase) &&
                    !lower.Contains("custom_opponents") &&
                    !lower.Contains("soundpack"))
                {
                    WriteEntry(entry, Path.Combine(_paths.DataWriteDir, name));
                    tomlCount++;
                }
                else if (IsImage(name) && lower.Contains("wallpapers"))
                {
                    WriteEntry(entry, Path.Combine(_paths.WallpaperWriteDir, name));
                    wallpaperCount++;
                }
                else if (IsImage(name) && lower.Contains("avatars"))
                {
                    WriteEntry(entry, Path.Combine(_paths.AvatarWriteDir, name));
                    avatarCount++;
                }
                else if (name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase) && lower.Contains("opponent"))
                {
                    WriteEntry(entry, Path.Combine(_paths.OpponentContentDir, name));
                    opponentCount++;
                }
            }

            _log.Info($"Импорт архива {fileName}: toml={tomlCount}, обои={wallpaperCount}, аватары={avatarCount}, противники={opponentCount}");
            if (tomlCount + wallpaperCount + avatarCount + opponentCount == 0)
            {
                return (false, "В архиве не найдено файлов data/*.toml, Wallpapers, Avatars или custom_opponents", null);
            }
            var message = $"Импортировано: {tomlCount} TOML, {wallpaperCount} обоев, {avatarCount} аватаров, {opponentCount} противников";
            return (true, message, BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "ImportDataZip");
            return (false, "Ошибка чтения архива: " + exception.Message, null);
        }
    }

    private static void WriteEntry(ZipArchiveEntry entry, string target)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        var temporary = target + ".tmp";
        using (var input = entry.Open())
        using (var output = File.Create(temporary))
        {
            input.CopyTo(output);
        }
        File.Move(temporary, target, true);
    }

    public (bool ok, string message, string packId, Dictionary<string, object> bootstrap) ImportSoundpack(string fileName, byte[] bytes)
    {
        if (bytes == null || bytes.Length == 0) return (false, "Архив пуст", null, null);
        try
        {
            using var archive = new ZipArchive(new MemoryStream(bytes), ZipArchiveMode.Read);
            var tomlEntry = archive.Entries
                .Where(e => e.Name.EndsWith(".toml", StringComparison.OrdinalIgnoreCase))
                .OrderByDescending(e => string.Equals(e.Name, "soundpack.toml", StringComparison.OrdinalIgnoreCase))
                .FirstOrDefault();
            if (tomlEntry == null) return (false, "В архиве нет .toml с описанием пака", null, null);

            string toml;
            using (var reader = new StreamReader(tomlEntry.Open(), Encoding.UTF8, true))
            {
                toml = reader.ReadToEnd();
            }
            var nameMatch = Regex.Match(toml, "^\\s*name\\s*=\\s*\"([^\"]*)\"", RegexOptions.Multiline);
            var displayName = nameMatch.Success && nameMatch.Groups[1].Value.Trim().Length > 0
                ? nameMatch.Groups[1].Value.Trim()
                : Path.GetFileNameWithoutExtension(fileName);

            var folder = SanitizeFileName(displayName, "Soundpack");
            var id = folder;
            var counter = 2;
            while (Directory.Exists(Path.Combine(_paths.SoundpackWriteDir, id)))
            {
                id = folder + "-" + counter;
                counter++;
            }
            var targetDir = Path.Combine(_paths.SoundpackWriteDir, id);
            Directory.CreateDirectory(targetDir);

            var audioCount = 0;
            foreach (var entry in archive.Entries)
            {
                if (string.IsNullOrEmpty(entry.Name)) continue;
                if (!IsAudio(entry.Name) && !entry.Name.EndsWith(".toml", StringComparison.OrdinalIgnoreCase)) continue;
                if (entry.Length > 20 * 1024 * 1024) continue;
                var target = Path.Combine(targetDir, Path.GetFileName(entry.Name));
                WriteEntry(entry, target);
                if (IsAudio(entry.Name)) audioCount++;
            }
            if (audioCount == 0)
            {
                Directory.Delete(targetDir, true);
                return (false, "В архиве нет аудиофайлов (.opus, .ogg, .mp3, .wav)", null, null);
            }
            _log.Info("Импортирован пак звуков " + displayName + " -> " + targetDir);
            return (true, $"Пак «{displayName}» загружен ({audioCount} файлов)", id, BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "ImportSoundpack");
            return (false, "Ошибка чтения пака: " + exception.Message, null, null);
        }
    }

    public (bool ok, string message, Dictionary<string, object> bootstrap) SaveCustomOpponent(string payloadJson)
    {
        try
        {
            using var document = JsonDocument.Parse(payloadJson);
            var root = document.RootElement;
            var name = root.TryGetProperty("name", out var nameElement) ? (nameElement.GetString() ?? string.Empty).Trim() : string.Empty;
            var toml = root.TryGetProperty("toml", out var tomlElement) ? (tomlElement.GetString() ?? string.Empty) : string.Empty;
            var avatarFileName = root.TryGetProperty("avatarFileName", out var avatarNameElement) ? (avatarNameElement.GetString() ?? string.Empty) : string.Empty;
            var avatarBase64 = root.TryGetProperty("avatarBase64", out var avatarElement) ? (avatarElement.GetString() ?? string.Empty) : string.Empty;
            var editId = root.TryGetProperty("editId", out var editElement) ? (editElement.GetString() ?? string.Empty).Trim() : string.Empty;

            if (string.IsNullOrWhiteSpace(name)) return (false, "Не указано имя противника", null);
            if (string.IsNullOrWhiteSpace(toml) || !toml.Contains("[opponent]", StringComparison.OrdinalIgnoreCase))
            {
                return (false, "Некорректное описание противника", null);
            }

            byte[] avatarBytes = null;
            if (!string.IsNullOrWhiteSpace(avatarBase64))
            {
                avatarBytes = Convert.FromBase64String(avatarBase64);
                if (avatarBytes.Length > 60 * 1024 * 1024) return (false, "Аватар слишком большой", null);
                var ext = Path.GetExtension(avatarFileName).ToLowerInvariant();
                if (!ImageExtensions.Contains(ext)) return (false, "Аватар должен быть изображением", null);
            }
            else
            {
                byte[] existingAvatar = null;
                var existingExtension = ".png";
                if (!string.IsNullOrEmpty(editId) &&
                    _opponentIndex.TryGetValue(editId, out var existingEntry) &&
                    TryReadAvatarFromZip(existingEntry.SourcePath, out existingAvatar, out existingExtension))
                {
                    avatarBytes = existingAvatar;
                    avatarFileName = "avatar" + existingExtension;
                }
                else
                {
                    // The avatar is part of the ZIP format even when the player did not pick one.
                    var defaultAvatar = FindFallbackAvatarFile();
                    if (defaultAvatar != null)
                    {
                        avatarBytes = File.ReadAllBytes(defaultAvatar);
                        avatarFileName = "avatar" + Path.GetExtension(defaultAvatar).ToLowerInvariant();
                    }
                }
            }
            if (avatarBytes != null)
            {
                if (string.IsNullOrWhiteSpace(avatarFileName)) avatarFileName = "avatar.png";
                toml = SetAvatarImage(toml, avatarFileName);
            }

            Directory.CreateDirectory(_paths.OpponentWriteDir);
            string target;
            var isEdit = !string.IsNullOrEmpty(editId);
            if (isEdit)
            {
                if (!_opponentIndex.TryGetValue(editId, out var existing))
                {
                    BuildBootstrap();
                    if (!_opponentIndex.TryGetValue(editId, out existing)) return (false, "Противник не найден", null);
                }
                if (!_paths.OpponentDirs.Any(dir => AppPaths.IsUnder(existing.SourcePath, dir)))
                {
                    return (false, "Файл находится вне папки custom_opponents", null);
                }
                target = existing.SourcePath;
            }
            else
            {
                var baseName = SanitizeFileName(name, "opponent");
                var fileName = baseName + ".zip";
                var counter = 2;
                while (File.Exists(Path.Combine(_paths.OpponentWriteDir, fileName)))
                {
                    fileName = baseName + "-" + counter + ".zip";
                    counter++;
                }
                target = Path.Combine(_paths.OpponentWriteDir, fileName);
            }

            var temporary = target + ".tmp";
            try
            {
                using (var stream = new FileStream(temporary, FileMode.Create, FileAccess.ReadWrite))
                using (var archive = new ZipArchive(stream, ZipArchiveMode.Create))
                {
                    var tomlEntry = archive.CreateEntry("opponent.toml", CompressionLevel.Optimal);
                    using (var writer = new StreamWriter(tomlEntry.Open(), new UTF8Encoding(false)))
                    {
                        writer.Write(toml);
                    }
                    if (avatarBytes != null)
                    {
                        var imageEntry = archive.CreateEntry(avatarFileName, CompressionLevel.Optimal);
                        using var output = imageEntry.Open();
                        output.Write(avatarBytes, 0, avatarBytes.Length);
                    }
                }
                File.Move(temporary, target, true);
            }
            catch
            {
                if (File.Exists(temporary)) File.Delete(temporary);
                throw;
            }
            _log.Info((isEdit ? "Изменён" : "Создан") + " кастомный противник " + target);
            return (true, $"Противник «{name}» " + (isEdit ? "обновлён" : "сохранён"), BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "SaveCustomOpponent");
            return (false, "Не удалось создать противника: " + exception.Message, null);
        }
    }

    private static bool TryReadAvatarFromZip(string zipPath, out byte[] bytes, out string extension)
    {
        bytes = null;
        extension = ".png";
        try
        {
            if (!File.Exists(zipPath) || Path.GetExtension(zipPath).ToLowerInvariant() != ".zip") return false;
            using var archive = ZipFile.OpenRead(zipPath);
            var entry = archive.Entries.FirstOrDefault(e => IsImage(e.FullName));
            if (entry == null || entry.Length > 60 * 1024 * 1024) return false;
            using var input = entry.Open();
            using var memory = new MemoryStream();
            input.CopyTo(memory);
            bytes = memory.ToArray();
            extension = Path.GetExtension(entry.FullName).ToLowerInvariant();
            return bytes.Length > 0;
        }
        catch
        {
            return false;
        }
    }

    private static string SetAvatarImage(string toml, string fileName)
    {
        var line = "avatar_image = \"" + fileName.Replace("\\", "/").Replace("\"", string.Empty) + "\"";
        if (Regex.IsMatch(toml, @"(?m)^\s*avatar_image\s*="))
        {
            return Regex.Replace(toml, @"(?m)^\s*avatar_image\s*=.*$", line, RegexOptions.None, TimeSpan.FromSeconds(1));
        }
        return Regex.Replace(toml, @"(?m)^\[opponent\]\s*$", "[opponent]\n" + line, RegexOptions.None, TimeSpan.FromSeconds(1));
    }

    public (bool ok, string message, Dictionary<string, object> bootstrap) SaveStandardPools(string toml)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(toml)) return (false, "Пустой список пулов", null);
            if (toml.Length > 4 * 1024 * 1024) return (false, "Слишком большой файл пулов", null);
            Directory.CreateDirectory(_paths.ContentDir);
            if (File.Exists(_paths.StandardPoolsFile))
            {
                try { File.Copy(_paths.StandardPoolsFile, _paths.StandardPoolsFile + ".bak", true); }
                catch (Exception backupError) { _log.Warn("Не удалось создать резервную копию пулов: " + backupError.Message); }
            }
            var temporary = _paths.StandardPoolsFile + ".tmp";
            File.WriteAllText(temporary, toml, new UTF8Encoding(false));
            File.Move(temporary, _paths.StandardPoolsFile, true);
            _log.Info("Сохранены пулы стандартных противников");
            return (true, "Пулы сохранены", BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "SaveStandardPools");
            return (false, "Не удалось сохранить пулы: " + exception.Message, null);
        }
    }

    public (bool ok, string message, Dictionary<string, object> bootstrap) ResetStandardPools()
    {
        try
        {
            if (File.Exists(_paths.StandardPoolsFile))
            {
                try { File.Copy(_paths.StandardPoolsFile, _paths.StandardPoolsFile + ".bak", true); }
                catch { /* best effort */ }
                File.Delete(_paths.StandardPoolsFile);
            }
            _log.Info("Сброшены пулы стандартных противников");
            return (true, "Пулы сброшены", BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "ResetStandardPools");
            return (false, "Не удалось сбросить пулы: " + exception.Message, null);
        }
    }

    public (bool ok, string message, Dictionary<string, object> bootstrap) DeleteCustomOpponent(string id)
    {
        try
        {
            if (string.IsNullOrWhiteSpace(id)) return (false, "Не указан противник", null);
            if (!_opponentIndex.TryGetValue(id, out var entry))
            {
                BuildBootstrap();
                if (!_opponentIndex.TryGetValue(id, out entry)) return (false, "Противник не найден", null);
            }
            if (!_paths.OpponentDirs.Any(dir => AppPaths.IsUnder(entry.SourcePath, dir)))
            {
                return (false, "Файл находится вне папки custom_opponents", null);
            }
            if (File.Exists(entry.SourcePath)) File.Delete(entry.SourcePath);
            _log.Info("Удалён кастомный противник " + entry.SourcePath);
            return (true, "Противник удалён", BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "DeleteCustomOpponent");
            return (false, "Не удалось удалить противника: " + exception.Message, null);
        }
    }

    public (bool ok, string message, Dictionary<string, object> bootstrap) DeleteSoundpack(string id)
    {
        try
        {
            if (string.Equals(id, "Default", StringComparison.OrdinalIgnoreCase))
            {
                return (false, "Стандартный пак удалить нельзя", null);
            }
            if (!_soundpackIndex.TryGetValue(id, out var entry))
            {
                BuildBootstrap();
                if (!_soundpackIndex.TryGetValue(id, out entry)) return (false, "Пак не найден", null);
            }
            if (string.Equals(Path.GetFileName(entry.Directory), "Default", StringComparison.OrdinalIgnoreCase))
            {
                return (false, "Стандартный пак удалить нельзя", null);
            }
            if (!_paths.SoundpackDirs.Any(dir => AppPaths.IsUnder(entry.Directory, dir)))
            {
                return (false, "Папка пака находится вне soundpacks", null);
            }
            if (!AppPaths.IsUnder(entry.Directory, _paths.SoundpackWriteDir))
            {
                return (false, "Штатные паки из UserData/Content удалить нельзя", null);
            }
            Directory.Delete(entry.Directory, true);
            _log.Info("Удалён пак звуков " + entry.Directory);
            return (true, "Пак удалён", BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "DeleteSoundpack");
            return (false, "Не удалось удалить пак: " + exception.Message, null);
        }
    }

    // --- reset ---------------------------------------------------------------

    public (bool ok, string message, Dictionary<string, object> bootstrap) FactoryReset()
    {
        try
        {
            DeleteFileIfExists(_paths.SettingsFile);
            DeleteFileIfExists(_paths.ProfileFile);
            DeleteFileIfExists(_paths.SettingsFile + ".bak");
            DeleteFileIfExists(_paths.ProfileFile + ".bak");

            // Other content is restored from embedded defaults; Avatars are regular files
            // without an embedded reserve, so the folder is kept intact.
            if (Directory.Exists(_paths.ContentDir))
            {
                foreach (var entry in Directory.EnumerateFileSystemEntries(_paths.ContentDir))
                {
                    if (string.Equals(Path.GetFileName(entry), "Avatars", StringComparison.OrdinalIgnoreCase)) continue;
                    if (Directory.Exists(entry)) Directory.Delete(entry, true);
                    else File.Delete(entry);
                }
            }
            DeleteDirectoryIfExists(_paths.OpponentAvatarCacheDir);

            _paths.EnsureDirectories();
            EnsureDefaults();
            _log.Info("Выполнен полный сброс данных");
            return (true, "Все данные сброшены", BuildBootstrap());
        }
        catch (Exception exception)
        {
            _log.Error(exception, "FactoryReset");
            return (false, "Не удалось сбросить данные: " + exception.Message, null);
        }
    }

    private static void DeleteFileIfExists(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { /* ignore */ }
    }

    private static void DeleteDirectoryIfExists(string path)
    {
        try { if (Directory.Exists(path)) Directory.Delete(path, true); } catch { /* ignore */ }
    }

    public static string SanitizeFileName(string name, string fallback)
    {
        var invalid = Path.GetInvalidFileNameChars();
        var builder = new StringBuilder();
        foreach (var ch in (name ?? string.Empty))
        {
            if (Array.IndexOf(invalid, ch) >= 0 || ch == '/' || ch == '\\') builder.Append('_');
            else builder.Append(ch);
        }
        var result = builder.ToString().Trim().Trim('.');
        if (result.Length > 60) result = result.Substring(0, 60).Trim();
        return string.IsNullOrWhiteSpace(result) ? fallback : result;
    }
}
