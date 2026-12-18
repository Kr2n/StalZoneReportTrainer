using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;

namespace ReportTrainer;

/// <summary>Command line switches understood by the desktop launcher.</summary>
public sealed class StartupOptions
{
    public bool SelfTest { get; set; }
    public string SelfTestOut { get; set; }
    public bool HostTest { get; set; }
    public string HostTestOut { get; set; }
    public bool Diag { get; set; }
    public string DiagOut { get; set; }
    public string ScreenshotDir { get; set; }
    public string UserDataDir { get; set; }
    public bool DevTools { get; set; }
    public bool LightTheme { get; set; }
    public bool Portable { get; set; }
    public bool MultipleInstances { get; set; }

    public bool IsAutomation => SelfTest || HostTest || Diag || !string.IsNullOrWhiteSpace(ScreenshotDir);

    public static StartupOptions Parse(string[] args)
    {
        var options = new StartupOptions();
        for (var i = 0; i < args.Length; i++)
        {
            var arg = args[i] ?? string.Empty;
            switch (arg.ToLowerInvariant())
            {
                case "--selftest":
                case "--self-test":
                    options.SelfTest = true;
                    break;
                case "--selftest-out":
                    options.SelfTestOut = NextValue(args, ref i) ?? Path.Combine(AppContext.BaseDirectory, "selftest.json");
                    break;
                case "--host-test":
                    options.HostTest = true;
                    break;
                case "--host-test-out":
                    options.HostTestOut = NextValue(args, ref i) ?? Path.Combine(AppContext.BaseDirectory, "hosttest.json");
                    break;
                case "--diag":
                case "--diagnostics":
                    options.Diag = true;
                    break;
                case "--diag-out":
                    options.DiagOut = NextValue(args, ref i);
                    break;
                case "--screenshots":
                    options.ScreenshotDir = NextValue(args, ref i);
                    break;
                case "--user-data":
                    options.UserDataDir = NextValue(args, ref i);
                    break;
                case "--devtools":
                    options.DevTools = true;
                    break;
                case "--light":
                    options.LightTheme = true;
                    break;
                case "--portable":
                    options.Portable = true;
                    break;
                case "--multiple":
                    options.MultipleInstances = true;
                    break;
            }
        }
        return options;
    }

    private static string NextValue(string[] args, ref int index)
    {
        if (index + 1 >= args.Length) return null;
        var value = args[index + 1];
        if (string.IsNullOrWhiteSpace(value) || value.StartsWith("--", StringComparison.Ordinal)) return null;
        index++;
        return value;
    }
}

/// <summary>All folders the game reads from and writes to.</summary>
public sealed class AppPaths
{
    public string BaseDir { get; private set; }
    public string UserDir { get; private set; }
    public string ContentDir { get; private set; }
    public string CacheDir { get; private set; }
    public string WebViewDataDir { get; private set; }
    public string SettingsFile { get; private set; }
    public string ProfileFile { get; private set; }
    public string OpponentAvatarCacheDir { get; private set; }
    public bool Portable { get; private set; }
    public bool UserDirFallback { get; private set; }
    public string UserDirProbeError { get; private set; } = string.Empty;

    public string DataWriteDir => Path.Combine(ContentDir, "data");
    public string WallpaperWriteDir => Path.Combine(ContentDir, "Wallpapers");
    public string WallpaperUserDir => WallpaperWriteDir;
    public string AvatarWriteDir => Path.Combine(ContentDir, "Avatars");
    public string AvatarUserDir => AvatarWriteDir;
    public string OpponentContentDir => Path.Combine(ContentDir, "custom_opponents");
    public string OpponentWriteDir => OpponentContentDir;
    public string SoundpackContentDir => Path.Combine(ContentDir, "soundpacks");
    public string SoundpackWriteDir => SoundpackContentDir;
    public string StandardPoolsFile => Path.Combine(ContentDir, "standard_pools.toml");

    public IReadOnlyList<string> DataDirs { get; private set; }
    public IReadOnlyList<string> WallpaperDirs { get; private set; }
    public IReadOnlyList<string> AvatarDirs { get; private set; }
    public IReadOnlyList<string> OpponentDirs { get; private set; }
    public IReadOnlyList<string> SoundpackDirs { get; private set; }

    public static AppPaths Create(StartupOptions options)
    {
        options ??= new StartupOptions();
        var baseDir = Path.TrimEndingDirectorySeparator(AppContext.BaseDirectory);
        var localUserDir = Path.Combine(baseDir, "UserData");

        string userDir;
        var localUsed = false;
        var userDirFallback = false;
        var userDirError = string.Empty;

        if (!string.IsNullOrWhiteSpace(options.UserDataDir))
        {
            userDir = Path.GetFullPath(options.UserDataDir);
        }
        else if (CanWriteDirectory(localUserDir, out var localError))
        {
            userDir = localUserDir;
            localUsed = true;
        }
        else
        {
            // Read-only installation or sandbox: fall back to the roaming profile.
            userDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "ReportTrainer");
            userDirFallback = true;
            userDirError = localError;
        }

        if (!CanWriteDirectory(userDir, out var userError))
        {
            var tempFallback = Path.Combine(Path.GetTempPath(), "ReportTrainer-" + Environment.UserName);
            if (CanWriteDirectory(tempFallback, out _))
            {
                userDir = tempFallback;
                userDirFallback = true;
                userDirError = userDirError + (string.IsNullOrEmpty(userDirError) ? "" : "; ") + userError;
            }
            else
            {
                userDirError = userDirError + (string.IsNullOrEmpty(userDirError) ? "" : "; ") + userError;
            }
        }

        var paths = new AppPaths
        {
            BaseDir = baseDir,
            UserDir = userDir,
            ContentDir = Path.Combine(userDir, "Content"),
            CacheDir = Path.Combine(userDir, "cache"),
            Portable = localUsed,
            UserDirFallback = userDirFallback,
            UserDirProbeError = userDirError,
            WebViewDataDir = Path.Combine(userDir, "cache", "WebView2"),
            SettingsFile = Path.Combine(userDir, "settings.json"),
            ProfileFile = Path.Combine(userDir, "profile.json"),
            OpponentAvatarCacheDir = Path.Combine(userDir, "cache", "opponent_avatars")
        };

        paths.DataDirs = Distinct(paths.DataWriteDir);
        paths.WallpaperDirs = Distinct(paths.WallpaperWriteDir);
        paths.AvatarDirs = Distinct(paths.AvatarWriteDir);
        paths.OpponentDirs = Distinct(paths.OpponentWriteDir);
        paths.SoundpackDirs = Distinct(paths.SoundpackWriteDir);

        return paths;
    }

    public void EnsureDirectories()
    {
        foreach (var dir in new[]
                 {
                     UserDir, ContentDir, CacheDir, WebViewDataDir,
                     DataWriteDir, WallpaperWriteDir, AvatarWriteDir,
                     OpponentWriteDir, SoundpackWriteDir
                 })
        {
            try { Directory.CreateDirectory(dir); } catch { /* best effort */ }
        }
    }

    public string Describe()
    {
        var builder = new StringBuilder();
        builder.Append("base=").Append(BaseDir);
        builder.Append("; user=").Append(UserDir);
        builder.Append("; content=").Append(ContentDir);
        builder.Append("; cache=").Append(CacheDir);
        builder.Append("; portable=").Append(Portable);
        builder.Append("; userFallback=").Append(UserDirFallback);
        if (!string.IsNullOrEmpty(UserDirProbeError)) builder.Append("; userError=").Append(UserDirProbeError);
        return builder.ToString();
    }

    /// <summary>Detailed environment report used by --diag and startup error handling.</summary>
    public string DiagnosticsText()
    {
        var builder = new StringBuilder();
        builder.AppendLine("StalZone Report Trainer diagnostics");
        builder.AppendLine("time: " + DateTimeOffset.Now.ToString("O"));
        builder.AppendLine("os: " + Environment.OSVersion + " (" + Environment.Version + ")");
        builder.AppendLine("user: " + Environment.UserName + " / " + Environment.UserDomainName);
        builder.AppendLine("base: " + BaseDir);
        builder.AppendLine("userData: " + UserDir);
        builder.AppendLine("contentDir: " + ContentDir);
        builder.AppendLine("cacheDir: " + CacheDir);
        builder.AppendLine("appData: " + Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData));
        builder.AppendLine("localAppData: " + Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData));
        builder.AppendLine("temp: " + Path.GetTempPath());
        builder.AppendLine("portable: " + Portable);
        builder.AppendLine("userDataFallback: " + UserDirFallback);
        builder.AppendLine("userDataWriteError: " + (string.IsNullOrEmpty(UserDirProbeError) ? "-" : UserDirProbeError));
        builder.AppendLine("baseWritable: " + IsWritable(BaseDir));
        builder.AppendLine("userDataWritable: " + CanWriteDirectory(UserDir, out var userError) + (string.IsNullOrEmpty(userError) ? "" : " (" + userError + ")"));
        builder.AppendLine("namedPipeAvailable: " + CanCreateNamedPipe());
        builder.AppendLine("webView2Runtime: " + DetectWebView2Runtime());
        return builder.ToString();
    }

    public static bool CanWriteDirectory(string directory, out string error)
    {
        error = string.Empty;
        if (string.IsNullOrWhiteSpace(directory))
        {
            error = "пустой путь";
            return false;
        }
        try
        {
            Directory.CreateDirectory(directory);
            var probe = Path.Combine(directory, ".write-probe-" + Guid.NewGuid().ToString("N"));
            using (var stream = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose))
            {
                stream.WriteByte(0);
            }
            return true;
        }
        catch (Exception exception)
        {
            error = exception.GetType().Name + ": " + exception.Message;
            return false;
        }
    }

    public static bool CanCreateNamedPipe()
    {
        try
        {
            using var server = new System.IO.Pipes.NamedPipeServerStream(
                "ReportTrainerProbe" + Guid.NewGuid().ToString("N"),
                System.IO.Pipes.PipeDirection.InOut,
                1,
                System.IO.Pipes.PipeTransmissionMode.Byte,
                System.IO.Pipes.PipeOptions.Asynchronous);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static string DetectWebView2Runtime()
    {
        try
        {
            var keys = new[]
            {
                @"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
                @"SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
            };
            foreach (var key in keys)
            {
                using var baseKey = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(key);
                var version = baseKey?.GetValue("pv") as string;
                if (!string.IsNullOrWhiteSpace(version)) return version;
                using var userKey = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(key);
                version = userKey?.GetValue("pv") as string;
                if (!string.IsNullOrWhiteSpace(version)) return version;
            }
        }
        catch { /* ignore */ }
        return "not detected";
    }

    public static bool IsUnder(string fullPath, string root)
    {
        if (string.IsNullOrEmpty(fullPath) || string.IsNullOrEmpty(root)) return false;
        var normalizedRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
        var normalizedPath = Path.GetFullPath(fullPath);
        if (string.Equals(normalizedPath, normalizedRoot, StringComparison.OrdinalIgnoreCase)) return true;
        return normalizedPath.StartsWith(normalizedRoot + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);
    }

    public static string RelativeUrlPath(string root, string fullPath)
    {
        var relative = Path.GetRelativePath(root, fullPath).Replace('\\', '/');
        return relative.TrimStart('/');
    }

    private static IReadOnlyList<string> Distinct(params string[] dirs)
    {
        var list = new List<string>();
        foreach (var dir in dirs)
        {
            if (string.IsNullOrWhiteSpace(dir)) continue;
            var full = Path.TrimEndingDirectorySeparator(Path.GetFullPath(dir));
            if (!list.Any(existing => string.Equals(existing, full, StringComparison.OrdinalIgnoreCase)))
            {
                list.Add(full);
            }
        }
        return list;
    }

    private static bool IsWritable(string dir)
    {
        try
        {
            var probe = Path.Combine(dir, ".write-probe-" + Guid.NewGuid().ToString("N"));
            using (var stream = new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose))
            {
                stream.WriteByte(0);
            }
            return true;
        }
        catch
        {
            return false;
        }
    }
}

/// <summary>Access to files embedded in the executable (web UI, default data, icon).</summary>
public static class EmbeddedAssets
{
    private static readonly Assembly Assembly = typeof(EmbeddedAssets).Assembly;
    private static readonly Dictionary<string, string> ResourceNames = BuildIndex();

    private static Dictionary<string, string> BuildIndex()
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var name in Assembly.GetManifestResourceNames())
        {
            var normalized = name.Replace('\\', '/');
            if (!map.ContainsKey(normalized)) map[normalized] = name;
        }
        return map;
    }

    public static bool Exists(string logicalName)
    {
        return ResourceNames.ContainsKey(logicalName.Replace('\\', '/'));
    }

    public static Stream Open(string logicalName)
    {
        var key = logicalName.Replace('\\', '/');
        if (!ResourceNames.TryGetValue(key, out var actual))
        {
            throw new FileNotFoundException("Embedded resource not found: " + logicalName);
        }
        return Assembly.GetManifestResourceStream(actual) ?? throw new FileNotFoundException("Embedded resource empty: " + logicalName);
    }

    public static byte[] ReadAllBytes(string logicalName)
    {
        using var stream = Open(logicalName);
        using var memory = new MemoryStream();
        stream.CopyTo(memory);
        return memory.ToArray();
    }

    public static string ReadAllText(string logicalName)
    {
        using var stream = Open(logicalName);
        using var reader = new StreamReader(stream, Encoding.UTF8, true);
        return reader.ReadToEnd();
    }

    public static void ExtractZipToDirectory(string logicalName, string targetDir)
    {
        Directory.CreateDirectory(targetDir);
        using var stream = Open(logicalName);
        using var archive = new System.IO.Compression.ZipArchive(stream, System.IO.Compression.ZipArchiveMode.Read);
        foreach (var entry in archive.Entries)
        {
            if (string.IsNullOrEmpty(entry.Name)) continue;
            var relative = entry.FullName.Replace('\\', '/').TrimStart('/');
            var parts = relative.Split('/', StringSplitOptions.RemoveEmptyEntries)
                .Where(part => part != "." && part != "..")
                .ToArray();
            if (parts.Length == 0) continue;
            var target = Path.Combine(targetDir, Path.Combine(parts));
            if (!AppPaths.IsUnder(target, targetDir)) continue;
            Directory.CreateDirectory(Path.GetDirectoryName(target)!);
            entry.ExtractToFile(target, true);
        }
    }

    public static string ContentHash()
    {
        using var sha = SHA256.Create();
        var buffer = new StringBuilder();
        foreach (var name in ResourceNames.Keys.Where(n => n.StartsWith("web/", StringComparison.OrdinalIgnoreCase)).OrderBy(n => n, StringComparer.Ordinal))
        {
            buffer.Append(name).Append('|');
            using var stream = Open(name);
            using var memory = new MemoryStream();
            stream.CopyTo(memory);
            buffer.Append(Convert.ToHexString(sha.ComputeHash(memory.ToArray()))).Append(';');
        }
        var overall = sha.ComputeHash(Encoding.UTF8.GetBytes(buffer.ToString()));
        return Convert.ToHexString(overall).Substring(0, 12).ToLowerInvariant();
    }
}

/// <summary>Small file logger; the UI never shows log paths, but they are essential for support.</summary>
public sealed class Logger
{
    private readonly string _path;
    private readonly object _sync = new();

    public Logger(AppPaths paths)
    {
        _path = Path.Combine(paths.UserDir, "app.log");
        try
        {
            MigrateLegacyLogs(paths.UserDir);
            Directory.CreateDirectory(paths.UserDir);
            if (File.Exists(_path) && new FileInfo(_path).Length > 2 * 1024 * 1024)
            {
                File.Move(_path, Path.Combine(paths.UserDir, "app.old.log"), true);
            }
        }
        catch { /* logging must never break the app */ }
    }

    private void MigrateLegacyLogs(string userDir)
    {
        var legacyDir = Path.Combine(userDir, "logs");
        if (!Directory.Exists(legacyDir)) return;

        var legacyCurrent = Path.Combine(legacyDir, "app.log");
        if (File.Exists(legacyCurrent))
        {
            if (!File.Exists(_path)) File.Move(legacyCurrent, _path);
            else
            {
                File.AppendAllText(_path, File.ReadAllText(legacyCurrent), Encoding.UTF8);
                File.Delete(legacyCurrent);
            }
        }

        var legacyOld = Path.Combine(legacyDir, "app.old.log");
        if (File.Exists(legacyOld))
        {
            var targetOld = Path.Combine(userDir, "app.old.log");
            if (!File.Exists(targetOld)) File.Move(legacyOld, targetOld);
            else File.Delete(legacyOld);
        }

        try
        {
            if (Directory.Exists(legacyDir)) Directory.Delete(legacyDir, true);
        }
        catch { /* best effort */ }
    }

    public string LogFilePath => _path;

    public void Info(string message) => Write("INFO", message);
    public void Warn(string message) => Write("WARN", message);
    public void Error(string message) => Write("ERROR", message);

    public void Error(Exception exception, string context = null)
    {
        Write("ERROR", (context == null ? string.Empty : context + ": ") + exception);
    }

    private void Write(string level, string message)
    {
        lock (_sync)
        {
            try
            {
                File.AppendAllText(_path, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss.fff} [{level}] {message}{Environment.NewLine}", Encoding.UTF8);
            }
            catch { /* ignore */ }
        }
    }
}



