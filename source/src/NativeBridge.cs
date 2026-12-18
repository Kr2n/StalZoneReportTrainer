using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Windows;
using Microsoft.Win32;

namespace ReportTrainer;

/// <summary>
/// COM-visible object exposed to JavaScript as chrome.webview.hostObjects.native.
/// Every method accepts/returns JSON strings so COM marshalling stays trivial.
/// </summary>
[ComVisible(true)]
[ClassInterface(ClassInterfaceType.AutoDual)]
public sealed class NativeBridge
{
    private readonly AppPaths _paths;
    private readonly ContentLibrary _library;
    private readonly Logger _log;
    private readonly Window _owner;
    private readonly string _selfTestOut;
    private readonly Action _toggleFullscreen;
    private int _exitRequested;

    public NativeBridge(AppPaths paths, ContentLibrary library, Logger log, Window owner, string selfTestOut, Action toggleFullscreen = null)
    {
        _paths = paths;
        _library = library;
        _log = log;
        _owner = owner;
        _selfTestOut = selfTestOut;
        _toggleFullscreen = toggleFullscreen;
    }

    public event Action<string> SelfTestReported;

    // --- payload -------------------------------------------------------------

    public string bootstrap()
    {
        return JsonSerializer.Serialize(_library.BuildBootstrap());
    }

    public string rescan()
    {
        try
        {
            return JsonSerializer.Serialize(Result(true, "Данные перечитаны", bootstrap: _library.BuildBootstrap()));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "rescan");
            return JsonSerializer.Serialize(Result(false, "Не удалось перечитать данные: " + exception.Message));
        }
    }

    public string saveSettings(string json)
    {
        try
        {
            _library.Store.Write(_paths.SettingsFile, json);
            return JsonSerializer.Serialize(Result(true, "Настройки сохранены"));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "saveSettings");
            return JsonSerializer.Serialize(Result(false, "Не удалось сохранить настройки: " + exception.Message));
        }
    }

    public string saveProfile(string json)
    {
        try
        {
            _library.Store.Write(_paths.ProfileFile, json);
            return JsonSerializer.Serialize(Result(true, "Профиль сохранён"));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "saveProfile");
            return JsonSerializer.Serialize(Result(false, "Не удалось сохранить профиль: " + exception.Message));
        }
    }

    // --- imports -------------------------------------------------------------

    public string importDataZip(string fileName, string base64)
    {
        try
        {
            var bytes = DecodeBase64(base64);
            var result = _library.ImportDataZip(fileName, bytes);
            return JsonSerializer.Serialize(Result(result.ok, result.message, bootstrap: result.bootstrap));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "importDataZip");
            return JsonSerializer.Serialize(Result(false, "Не удалось импортировать архив: " + exception.Message));
        }
    }

    public string importSoundpack(string fileName, string base64)
    {
        try
        {
            var bytes = DecodeBase64(base64);
            var result = _library.ImportSoundpack(fileName, bytes);
            var payload = new Dictionary<string, object>
            {
                ["ok"] = result.ok,
                ["message"] = result.message,
                ["packId"] = result.packId
            };
            if (result.bootstrap != null) payload["bootstrap"] = result.bootstrap;
            return JsonSerializer.Serialize(payload);
        }
        catch (Exception exception)
        {
            _log.Error(exception, "importSoundpack");
            return JsonSerializer.Serialize(Result(false, "Не удалось загрузить пак звуков: " + exception.Message));
        }
    }

    public string saveWallpaper(string fileName, string base64)
    {
        try
        {
            var bytes = DecodeBase64(base64);
            var result = _library.SaveWallpaper(fileName, bytes);
            var payload = new Dictionary<string, object>
            {
                ["ok"] = result.ok,
                ["message"] = result.message,
                ["id"] = result.id
            };
            if (result.bootstrap != null) payload["bootstrap"] = result.bootstrap;
            return JsonSerializer.Serialize(payload);
        }
        catch (Exception exception)
        {
            _log.Error(exception, "saveWallpaper");
            return JsonSerializer.Serialize(Result(false, "Не удалось сохранить обои: " + exception.Message));
        }
    }

    public string deleteWallpaper(string id)
    {
        try
        {
            var result = _library.DeleteWallpaper(id);
            return JsonSerializer.Serialize(Result(result.ok, result.message, bootstrap: result.bootstrap));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "deleteWallpaper");
            return JsonSerializer.Serialize(Result(false, "Не удалось удалить обои: " + exception.Message));
        }
    }

    public string saveStandardPools(string toml)
    {
        try
        {
            var result = _library.SaveStandardPools(toml);
            return JsonSerializer.Serialize(Result(result.ok, result.message, bootstrap: result.bootstrap));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "saveStandardPools");
            return JsonSerializer.Serialize(Result(false, "Не удалось сохранить пулы: " + exception.Message));
        }
    }

    public string resetStandardPools()
    {
        try
        {
            var result = _library.ResetStandardPools();
            return JsonSerializer.Serialize(Result(result.ok, result.message, bootstrap: result.bootstrap));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "resetStandardPools");
            return JsonSerializer.Serialize(Result(false, "Не удалось сбросить пулы: " + exception.Message));
        }
    }

    public string saveCustomOpponent(string json)
    {
        try
        {
            var result = _library.SaveCustomOpponent(json);
            return JsonSerializer.Serialize(Result(result.ok, result.message, bootstrap: result.bootstrap));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "saveCustomOpponent");
            return JsonSerializer.Serialize(Result(false, "Не удалось создать противника: " + exception.Message));
        }
    }

    public string deleteCustomOpponent(string id)
    {
        try
        {
            var result = _library.DeleteCustomOpponent(id);
            return JsonSerializer.Serialize(Result(result.ok, result.message, bootstrap: result.bootstrap));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "deleteCustomOpponent");
            return JsonSerializer.Serialize(Result(false, "Не удалось удалить противника: " + exception.Message));
        }
    }

    public string deleteSoundpack(string id)
    {
        try
        {
            var result = _library.DeleteSoundpack(id);
            return JsonSerializer.Serialize(Result(result.ok, result.message, bootstrap: result.bootstrap));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "deleteSoundpack");
            return JsonSerializer.Serialize(Result(false, "Не удалось удалить пак: " + exception.Message));
        }
    }

    public string factoryReset()
    {
        try
        {
            var result = _library.FactoryReset();
            return JsonSerializer.Serialize(Result(result.ok, result.message, bootstrap: result.bootstrap));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "factoryReset");
            return JsonSerializer.Serialize(Result(false, "Не удалось сбросить данные: " + exception.Message));
        }
    }

    // --- unified data archive ------------------------------------------------

    public string exportDataArchive(string optionsJson)
    {
        try
        {
            using var document = JsonDocument.Parse(string.IsNullOrWhiteSpace(optionsJson) ? "{}" : optionsJson);
            bool Has(string name) => document.RootElement.TryGetProperty(name, out var value) &&
                                     value.ValueKind == JsonValueKind.True;
            var dialog = new SaveFileDialog
            {
                Title = "Экспорт данных Report Trainer",
                FileName = "report-trainer-data.zip",
                DefaultExt = ".zip",
                Filter = "ZIP (*.zip)|*.zip",
                InitialDirectory = _paths.UserDir,
                AddExtension = true,
                OverwritePrompt = true
            };
            if (dialog.ShowDialog(_owner) != true)
            {
                return JsonSerializer.Serialize(new Dictionary<string, object>
                {
                    ["ok"] = false,
                    ["canceled"] = true,
                    ["message"] = "Экспорт отменён"
                });
            }

            var count = 0;
            var temporary = Path.Combine(Path.GetTempPath(),
                "report-trainer-data-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".zip");
            using (var archive = ZipFile.Open(temporary, ZipArchiveMode.Create))
            {
                void AddFile(string path, string entryName)
                {
                    if (!File.Exists(path)) return;
                    archive.CreateEntryFromFile(path, entryName.Replace('\\', '/'), CompressionLevel.Optimal);
                    count++;
                }

                void AddDir(string dir, string prefix, Func<string, bool>? filter = null)
                {
                    if (!Directory.Exists(dir)) return;
                    foreach (var file in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories))
                    {
                        if (filter != null && !filter(file)) continue;
                        var relative = Path.GetRelativePath(dir, file).Replace('\\', '/');
                        AddFile(file, prefix + "/" + relative);
                    }
                }

                if (Has("settings")) AddFile(_paths.SettingsFile, "settings.json");
                if (Has("profile")) AddFile(_paths.ProfileFile, "profile.json");
                if (Has("pools")) AddFile(_paths.StandardPoolsFile, "standard_pools.toml");
                if (Has("data")) AddDir(_paths.DataWriteDir, "data", file => file.EndsWith(".toml", StringComparison.OrdinalIgnoreCase));
                if (Has("wallpapers")) AddDir(_paths.WallpaperWriteDir, "Wallpapers");
                if (Has("avatars")) AddDir(_paths.AvatarWriteDir, "Avatars");
                if (Has("opponents")) AddDir(_paths.OpponentWriteDir, "custom_opponents");
                if (Has("soundpacks")) AddDir(_paths.SoundpackWriteDir, "soundpacks");
            }

            var savedPath = dialog.FileName;
            try
            {
                File.Copy(temporary, savedPath, true);
            }
            catch (Exception copyError)
            {
                _log.Warn("Не удалось сохранить архив в выбранную папку: " + copyError.Message);
                savedPath = Path.Combine(_paths.UserDir,
                    "report-trainer-data-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".zip");
                try
                {
                    File.Copy(temporary, savedPath, true);
                }
                catch (Exception fallbackError)
                {
                    _log.Warn("Не удалось сохранить архив в UserData: " + fallbackError.Message);
                    savedPath = temporary;
                }
            }
            if (!string.Equals(savedPath, temporary, StringComparison.OrdinalIgnoreCase))
            {
                try { File.Delete(temporary); } catch { /* keep temp file */ }
            }
            _log.Info($"Экспортирован архив данных: {savedPath}, файлов={count}");
            return JsonSerializer.Serialize(Result(true, "Данные экспортированы: " + count + " файлов", path: savedPath));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "exportDataArchive");
            return JsonSerializer.Serialize(Result(false, "Не удалось экспортировать данные: " + exception.Message));
        }
    }

    public string inspectDataArchive(string fileName, string base64)
    {
        try
        {
            var bytes = Convert.FromBase64String(base64);
            using var stream = new MemoryStream(bytes);
            using var archive = new ZipArchive(stream, ZipArchiveMode.Read);
            var available = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var entry in archive.Entries)
            {
                var full = entry.FullName.Replace('\\', '/').TrimStart('/');
                if (string.IsNullOrEmpty(entry.Name)) continue;
                if (full.Equals("settings.json", StringComparison.OrdinalIgnoreCase)) available.Add("settings");
                else if (full.Equals("profile.json", StringComparison.OrdinalIgnoreCase)) available.Add("profile");
                else if (full.Equals("standard_pools.toml", StringComparison.OrdinalIgnoreCase)) available.Add("pools");
                else if (full.StartsWith("data/", StringComparison.OrdinalIgnoreCase) &&
                         full.EndsWith(".toml", StringComparison.OrdinalIgnoreCase)) available.Add("data");
                else if (full.StartsWith("Wallpapers/", StringComparison.OrdinalIgnoreCase)) available.Add("wallpapers");
                else if (full.StartsWith("Avatars/", StringComparison.OrdinalIgnoreCase)) available.Add("avatars");
                else if (full.StartsWith("custom_opponents/", StringComparison.OrdinalIgnoreCase)) available.Add("opponents");
                else if (full.StartsWith("soundpacks/", StringComparison.OrdinalIgnoreCase)) available.Add("soundpacks");
                else if (full.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) available.Add("opponents");
            }
            return JsonSerializer.Serialize(new Dictionary<string, object>
            {
                ["ok"] = true,
                ["fileName"] = Path.GetFileName(fileName),
                ["available"] = available.ToList()
            });
        }
        catch (Exception exception)
        {
            _log.Error(exception, "inspectDataArchive");
            return JsonSerializer.Serialize(Result(false, "Не удалось прочитать архив: " + exception.Message));
        }
    }

    public string importDataArchive(string fileName, string base64, string categoriesCsv)
    {
        try
        {
            var selected = new HashSet<string>(
                (categoriesCsv ?? string.Empty).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries),
                StringComparer.OrdinalIgnoreCase);
            if (selected.Count == 0) return JsonSerializer.Serialize(Result(false, "Не выбраны данные для импорта"));

            var bytes = Convert.FromBase64String(base64);
            using var stream = new MemoryStream(bytes);
            using var archive = new ZipArchive(stream, ZipArchiveMode.Read);
            var count = 0;

            string SafeTarget(string root, string relative)
            {
                var clean = relative.Replace('/', Path.DirectorySeparatorChar).Replace('\\', Path.DirectorySeparatorChar);
                var target = Path.GetFullPath(Path.Combine(root, clean));
                var fullRoot = Path.GetFullPath(root) + Path.DirectorySeparatorChar;
                if (!target.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Недопустимый путь в архиве: " + relative);
                return target;
            }

            void WriteEntry(ZipArchiveEntry entry, string target)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                entry.ExtractToFile(target, true);
                count++;
            }

            foreach (var entry in archive.Entries)
            {
                var full = entry.FullName.Replace('\\', '/').TrimStart('/');
                if (string.IsNullOrEmpty(entry.Name)) continue;
                if (selected.Contains("settings") && full.Equals("settings.json", StringComparison.OrdinalIgnoreCase))
                    WriteEntry(entry, _paths.SettingsFile);
                else if (selected.Contains("profile") && full.Equals("profile.json", StringComparison.OrdinalIgnoreCase))
                    WriteEntry(entry, _paths.ProfileFile);
                else if (selected.Contains("pools") && full.Equals("standard_pools.toml", StringComparison.OrdinalIgnoreCase))
                    WriteEntry(entry, _paths.StandardPoolsFile);
                else if (selected.Contains("data") && full.StartsWith("data/", StringComparison.OrdinalIgnoreCase) &&
                         full.EndsWith(".toml", StringComparison.OrdinalIgnoreCase))
                    WriteEntry(entry, SafeTarget(_paths.DataWriteDir, full.Substring("data/".Length)));
                else if (selected.Contains("wallpapers") && full.StartsWith("Wallpapers/", StringComparison.OrdinalIgnoreCase))
                    WriteEntry(entry, SafeTarget(_paths.WallpaperWriteDir, full.Substring("Wallpapers/".Length)));
                else if (selected.Contains("avatars") && full.StartsWith("Avatars/", StringComparison.OrdinalIgnoreCase))
                    WriteEntry(entry, SafeTarget(_paths.AvatarWriteDir, full.Substring("Avatars/".Length)));
                else if (selected.Contains("opponents") && full.StartsWith("custom_opponents/", StringComparison.OrdinalIgnoreCase))
                    WriteEntry(entry, SafeTarget(_paths.OpponentWriteDir, full.Substring("custom_opponents/".Length)));
                else if (selected.Contains("opponents") && full.EndsWith(".zip", StringComparison.OrdinalIgnoreCase) &&
                         !full.Contains("/"))
                    WriteEntry(entry, SafeTarget(_paths.OpponentWriteDir, full));
                else if (selected.Contains("soundpacks") && full.StartsWith("soundpacks/", StringComparison.OrdinalIgnoreCase))
                    WriteEntry(entry, SafeTarget(_paths.SoundpackWriteDir, full.Substring("soundpacks/".Length)));
            }

            if (count == 0) return JsonSerializer.Serialize(Result(false, "В архиве нет выбранных данных"));
            var bootstrap = _library.BuildBootstrap();
            _log.Info($"Импортирован архив {fileName}: {count} файлов");
            return JsonSerializer.Serialize(Result(true, "Импортировано файлов: " + count, bootstrap: bootstrap));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "importDataArchive");
            return JsonSerializer.Serialize(Result(false, "Не удалось импортировать архив: " + exception.Message));
        }
    }

    // --- settings files ------------------------------------------------------

    public string exportSettings(string json)
    {
        try
        {
            using var _ = JsonDocument.Parse(json);
            var dialog = new SaveFileDialog
            {
                Title = "Экспорт настроек Report Trainer",
                FileName = "report-trainer-settings.json",
                DefaultExt = ".json",
                Filter = "JSON (*.json)|*.json|Все файлы (*.*)|*.*",
                InitialDirectory = _paths.UserDir,
                AddExtension = true,
                OverwritePrompt = true
            };
            if (dialog.ShowDialog(_owner) != true)
            {
                return JsonSerializer.Serialize(new Dictionary<string, object> { ["ok"] = false, ["canceled"] = true, ["message"] = "Экспорт отменён" });
            }
            File.WriteAllText(dialog.FileName, json, new UTF8Encoding(false));
            _log.Info("Настройки экспортированы в " + dialog.FileName);
            return JsonSerializer.Serialize(Result(true, "Настройки сохранены", path: dialog.FileName));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "exportSettings");
            return JsonSerializer.Serialize(Result(false, "Не удалось экспортировать настройки: " + exception.Message));
        }
    }

    public string importSettings()
    {
        try
        {
            var dialog = new OpenFileDialog
            {
                Title = "Импорт настроек Report Trainer",
                Filter = "JSON (*.json)|*.json|Все файлы (*.*)|*.*",
                InitialDirectory = _paths.UserDir,
                CheckFileExists = true,
                Multiselect = false
            };
            if (dialog.ShowDialog(_owner) != true)
            {
                return JsonSerializer.Serialize(new Dictionary<string, object> { ["ok"] = false, ["canceled"] = true, ["message"] = "Импорт отменён" });
            }
            var text = File.ReadAllText(dialog.FileName, Encoding.UTF8);
            using var _ = JsonDocument.Parse(text);
            return JsonSerializer.Serialize(new Dictionary<string, object>
            {
                ["ok"] = true,
                ["json"] = text,
                ["path"] = dialog.FileName
            });
        }
        catch (Exception exception)
        {
            _log.Error(exception, "importSettings");
            return JsonSerializer.Serialize(Result(false, "Не удалось импортировать настройки: " + exception.Message));
        }
    }

    // --- OS integration ------------------------------------------------------

    private string ResolveRootUserData()
    {
        var root = Path.Combine(_paths.BaseDir, "UserData");
        try
        {
            Directory.CreateDirectory(root);
            return root;
        }
        catch
        {
            return _paths.UserDir;
        }
    }

    public string openFolder(string kind)
    {
        var targetPath = string.Empty;
        try
        {
            targetPath = kind switch
            {
                "content" => _paths.ContentDir,
                "data" => _paths.DataWriteDir,
                "opponents" => _paths.OpponentWriteDir,
                "wallpapers" => _paths.WallpaperUserDir,
                "soundpacks" => _paths.SoundpackWriteDir,
                "user" => ResolveRootUserData(),
                _ => _paths.BaseDir
            };
            Directory.CreateDirectory(targetPath);
            // Ask the existing Windows shell first: spawning explorer.exe fails with
            // 0xc0000142 in restricted/sandboxed sessions.
            if (!TryOpenFolderNative(targetPath) && !TryShellOpenFolder(targetPath))
            {
                return JsonSerializer.Serialize(Result(false,
                    "Не удалось открыть папку. Путь: " + targetPath));
            }
            return JsonSerializer.Serialize(Result(true, "Открыта папка " + targetPath, path: targetPath));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "openFolder");
            return JsonSerializer.Serialize(Result(false,
                "Не удалось открыть папку: " + targetPath + "\n" + exception.Message));
        }
    }

    public string openUrl(string url)
    {
        try
        {
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
                (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            {
                return JsonSerializer.Serialize(Result(false, "Разрешены только http/https ссылки"));
            }
            Process.Start(new ProcessStartInfo { FileName = uri.AbsoluteUri, UseShellExecute = true });
            return JsonSerializer.Serialize(Result(true, "Ссылка открыта"));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "openUrl");
            return JsonSerializer.Serialize(Result(false, "Не удалось открыть ссылку: " + exception.Message));
        }
    }

    public string copyText(string text)
    {
        for (var attempt = 0; attempt < 4; attempt++)
        {
            try
            {
                Clipboard.SetText(text ?? string.Empty);
                return JsonSerializer.Serialize(Result(true, "Скопировано"));
            }
            catch (Exception exception)
            {
                if (attempt == 3)
                {
                    _log.Error(exception, "copyText");
                    return JsonSerializer.Serialize(Result(false, "Буфер обмена недоступен: " + exception.Message));
                }
                Thread.Sleep(30);
            }
        }
        return JsonSerializer.Serialize(Result(false, "Буфер обмена недоступен"));
    }

    public string exit()
    {
        if (Interlocked.Exchange(ref _exitRequested, 1) == 0)
        {
            _log.Info("Выход по запросу интерфейса");
            Application.Current.Dispatcher.BeginInvoke(new Action(() =>
            {
                Application.Current.Shutdown(0);
            }));
        }
        return JsonSerializer.Serialize(Result(true, "Выход"));
    }

    public string toggleFullscreen()
    {
        try
        {
            Application.Current.Dispatcher.BeginInvoke(new Action(() => _toggleFullscreen?.Invoke()));
            return JsonSerializer.Serialize(Result(true, "Полный экран"));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "toggleFullscreen");
            return JsonSerializer.Serialize(Result(false, exception.Message));
        }
    }

    // --- automation ----------------------------------------------------------

    public string log(string message)
    {
        _log.Info("[JS] " + (message ?? string.Empty));
        return JsonSerializer.Serialize(Result(true, "ok"));
    }

    public string reportSelfTest(string json)
    {
        try
        {
            if (!string.IsNullOrWhiteSpace(_selfTestOut))
            {
                var directory = Path.GetDirectoryName(_selfTestOut);
                if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
                File.WriteAllText(_selfTestOut, json, new UTF8Encoding(false));
            }
            _log.Info("Self-test результат получен (" + (json?.Length ?? 0) + " байт)");
            SelfTestReported?.Invoke(json ?? "{}");
            return JsonSerializer.Serialize(Result(true, "Self-test принят"));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "reportSelfTest");
            return JsonSerializer.Serialize(Result(false, "Не удалось сохранить self-test: " + exception.Message));
        }
    }

    // --- helpers -------------------------------------------------------------

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHParseDisplayName(string pszName, IntPtr pbc, out IntPtr ppidl, uint sfgaoIn, out uint psfgaoOut);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
    private static extern int SHOpenFolderAndSelectItems(IntPtr pidlFolder, uint cidl, IntPtr[] apidl, uint dwFlags);

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr ShellExecute(IntPtr hwnd, string operation, string file, string parameters,
        string directory, int showCommand);

    [DllImport("ole32.dll")]
    private static extern void CoTaskMemFree(IntPtr pv);

    private static bool TryOpenFolderNative(string path)
    {
        IntPtr pidl = IntPtr.Zero;
        try
        {
            uint attributes;
            if (SHParseDisplayName(path, IntPtr.Zero, out pidl, 0, out attributes) != 0 || pidl == IntPtr.Zero)
            {
                return false;
            }
            return SHOpenFolderAndSelectItems(pidl, 0, null, 0) == 0;
        }
        catch
        {
            return false;
        }
        finally
        {
            if (pidl != IntPtr.Zero) CoTaskMemFree(pidl);
        }
    }

    private static bool TryShellOpenFolder(string path)
    {
        try
        {
            var result = ShellExecute(IntPtr.Zero, "open", path, null, null, 1);
            if ((long)result > 32) return true;
        }
        catch { /* fall through */ }
        try
        {
            var start = new ProcessStartInfo
            {
                FileName = path,
                UseShellExecute = true
            };
            Process.Start(start);
            return true;
        }
        catch { /* try explorer */ }
        try
        {
            var start = new ProcessStartInfo
            {
                FileName = "explorer.exe",
                Arguments = "\"" + path + "\"",
                UseShellExecute = false
            };
            Process.Start(start);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private byte[] DecodeBase64(string base64)
    {
        if (string.IsNullOrWhiteSpace(base64)) throw new ArgumentException("Пустые данные");
        var cleaned = base64.Trim();
        var comma = cleaned.IndexOf(',');
        if (comma >= 0 && cleaned.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
        {
            cleaned = cleaned.Substring(comma + 1);
        }
        cleaned = cleaned.Replace("\r", string.Empty).Replace("\n", string.Empty).Replace(" ", string.Empty);
        return Convert.FromBase64String(cleaned);
    }

    private static Dictionary<string, object> Result(bool ok, string message, Dictionary<string, object> bootstrap = null, string path = null)
    {
        var payload = new Dictionary<string, object>
        {
            ["ok"] = ok,
            ["message"] = message ?? string.Empty
        };
        if (bootstrap != null) payload["bootstrap"] = bootstrap;
        if (path != null) payload["path"] = path;
        return payload;
    }
}
