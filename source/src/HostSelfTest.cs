using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.Json;

namespace ReportTrainer;

/// <summary>
/// Headless integration test for the filesystem/zip layer. Run with
///   ReportTrainer.exe --host-test --user-data &lt;temp&gt;
/// It writes a JSON report and never touches real game content except with
/// uniquely prefixed temporary files, which are removed afterwards.
/// </summary>
public static class HostSelfTest
{
    public static int Run(AppPaths paths, ContentLibrary library, Logger log, string outputPath)
    {
        var checks = new List<Dictionary<string, object>>();
        var prefix = "hosttest_" + Guid.NewGuid().ToString("N").Substring(0, 8);
        var created = new List<string>();

        // Avatars have no embedded reserve: seed one in the temporary user data for the test run.
        try
        {
            Directory.CreateDirectory(paths.AvatarWriteDir);
            var testAvatar = Path.Combine(paths.AvatarWriteDir, "avatar_test.png");
            if (!File.Exists(testAvatar)) File.WriteAllBytes(testAvatar, TinyPng());
        }
        catch { /* ignore */ }

        void Check(string name, Func<string> action)
        {
            try
            {
                var detail = action();
                checks.Add(new Dictionary<string, object> { ["name"] = name, ["ok"] = true, ["detail"] = detail ?? string.Empty });
                log.Info("HOSTTEST PASS " + name);
            }
            catch (Exception exception)
            {
                checks.Add(new Dictionary<string, object> { ["name"] = name, ["ok"] = false, ["detail"] = exception.ToString() });
                log.Error(exception, "HOSTTEST FAIL " + name);
            }
        }

        Check("defaults: bootstrap has catalogs", () =>
        {
            var payload = library.BuildBootstrap();
            var files = (Dictionary<string, string>)payload["files"];
            if (files.Count < 5) throw new Exception("catalogs=" + files.Count);
            if (!files.ContainsKey("reasons")) throw new Exception("no report_reasons.toml");
            if (((List<Dictionary<string, object>>)payload["wallpapers"]).Count == 0) throw new Exception("no wallpapers");
            var avatar = (string)payload["defaultAvatarUrl"];
            if (string.IsNullOrWhiteSpace(avatar)) throw new Exception("no default avatar");
            return "files=" + files.Count;
        });

        Check("settings: JSON write/read round-trip", () =>
        {
            var probe = Path.Combine(paths.UserDir, prefix + "_settings.json");
            created.Add(probe);
            var json = "{\"countdown\":7,\"customModes\":[{\"name\":\"x\"}]}";
            library.Store.Write(probe, json);
            var warnings = new List<string>();
            var read = library.Store.Read(probe, warnings);
            if (read != json) throw new Exception("round-trip mismatch");
            var broken = Path.Combine(paths.UserDir, prefix + "_broken.json");
            created.Add(broken);
            File.WriteAllText(broken, "{not json");
            var result = library.Store.Read(broken, warnings);
            if (result != null) throw new Exception("broken json accepted");
            if (!warnings.Any(w => w.Contains("повреждён"))) throw new Exception("no corruption warning");
            return "ok";
        });

        Check("import: data archive", () =>
        {
            var nestedOpponent = BuildOpponentZip(prefix + "_Nested", prefix + "_nested.png");
            var archiveBytes = BuildDataArchive(prefix, nestedOpponent);
            var result = library.ImportDataZip(prefix + ".zip", archiveBytes);
            if (!result.ok) throw new Exception(result.message);

            var tomlPath = Path.Combine(paths.DataWriteDir, prefix + ".toml");
            var wallpaperPath = Path.Combine(paths.WallpaperWriteDir, prefix + ".png");
            var avatarPath = Path.Combine(paths.AvatarWriteDir, prefix + ".png");
            var opponentPath = Path.Combine(paths.OpponentContentDir, prefix + "_opponent.zip");
            created.Add(tomlPath);
            created.Add(wallpaperPath);
            created.Add(avatarPath);
            created.Add(opponentPath);
            created.Add(Path.Combine(paths.DataWriteDir, "escaped_" + prefix + ".toml"));
            if (!File.Exists(tomlPath)) throw new Exception("toml not extracted");
            if (!File.Exists(wallpaperPath)) throw new Exception("wallpaper not extracted");
            if (!File.Exists(avatarPath)) throw new Exception("avatar not extracted");
            if (!File.Exists(opponentPath)) throw new Exception("opponent zip not extracted");

            var escaped = Path.Combine(paths.BaseDir, "escaped_" + prefix + ".toml");
            if (File.Exists(escaped)) throw new Exception("zip-slip: file escaped data dir");

            var payload = library.BuildBootstrap();
            var wallpapers = (List<Dictionary<string, object>>)payload["wallpapers"];
            if (!wallpapers.Any(w => ((string)w["url"]).Contains(prefix + ".png"))) throw new Exception("wallpaper missing in bootstrap");
            var opponents = (List<Dictionary<string, object>>)payload["customOpponents"];
            if (!opponents.Any(o => o["toml"].ToString().Contains(prefix + "_Nested"))) throw new Exception("imported opponent missing");
            foreach (var entry in opponents.Where(o => o["toml"].ToString().Contains(prefix + "_Nested")).ToList())
            {
                library.DeleteCustomOpponent((string)entry["id"]);
            }
            created.Remove(opponentPath);
            return "toml+wallpaper+avatar+opponent";
        });

        Check("wallpapers: save and delete custom file", () =>
        {
            var save = library.SaveWallpaper(prefix + "_wall.png", TinyPng());
            if (!save.ok) throw new Exception(save.message);
            if (string.IsNullOrWhiteSpace(save.id)) throw new Exception("no wallpaper id");
            var saved = (List<Dictionary<string, object>>)save.bootstrap["wallpapers"];
            if (!saved.Any(w => (string)w["id"] == save.id && (bool)w["custom"])) throw new Exception("custom wallpaper not listed");
            var delete = library.DeleteWallpaper(save.id);
            if (!delete.ok) throw new Exception(delete.message);
            var after = (List<Dictionary<string, object>>)delete.bootstrap["wallpapers"];
            if (after.Any(w => (string)w["id"] == save.id)) throw new Exception("wallpaper still listed");
            return save.id;
        });

        Check("import: data archive rejects empty file", () =>
        {
            var result = library.ImportDataZip("empty.zip", Array.Empty<byte>());
            if (result.ok) throw new Exception("empty archive accepted");
            return result.message;
        });

        Check("soundpack: import, scan and delete", () =>
        {
            var bytes = BuildSoundpackZip("SelfTest Pack");
            var import = library.ImportSoundpack("selftest_sound.zip", bytes);
            if (!import.ok) throw new Exception(import.message);
            var dir = Path.Combine(paths.SoundpackWriteDir, import.packId);
            created.Add(dir);
            if (!Directory.Exists(dir)) throw new Exception("pack dir missing");
            var payload = library.BuildBootstrap();
            var packs = (List<Dictionary<string, object>>)payload["soundPacks"];
            if (!packs.Any(p => (string)p["id"] == import.packId)) throw new Exception("pack not scanned");
            var delete = library.DeleteSoundpack(import.packId);
            if (!delete.ok) throw new Exception(delete.message);
            if (Directory.Exists(dir)) throw new Exception("pack dir still exists");
            return import.packId;
        });

        Check("soundpack: default cannot be deleted", () =>
        {
            var result = library.DeleteSoundpack("Default");
            if (result.ok) throw new Exception("default pack was deleted");
            return result.message;
        });

        Check("opponents: duplicate names are not a problem", () =>
        {
            var first = library.SaveCustomOpponent(BuildOpponentPayload(prefix + "_Opp", prefix + "_opp.png"));
            if (!first.ok) throw new Exception(first.message);
            var second = library.SaveCustomOpponent(BuildOpponentPayload(prefix + "_Opp", prefix + "_opp.png"));
            if (!second.ok) throw new Exception(second.message);
            var payload = library.BuildBootstrap();
            var opponents = (List<Dictionary<string, object>>)payload["customOpponents"];
            var matching = opponents.Where(o => o["toml"].ToString().Contains(prefix + "_Opp")).ToList();
            if (matching.Count != 2) throw new Exception("expected 2 copies, got " + matching.Count);
            foreach (var entry in matching)
            {
                var delete = library.DeleteCustomOpponent((string)entry["id"]);
                if (!delete.ok) throw new Exception(delete.message);
            }
            return "two copies created and removed";
        });

        // Cleanup
        foreach (var file in created)
        {
            try
            {
                if (File.Exists(file)) File.Delete(file);
                else if (Directory.Exists(file)) Directory.Delete(file, true);
            }
            catch (Exception exception)
            {
                log.Warn("hosttest cleanup: " + file + " -> " + exception.Message);
            }
        }

        var failed = checks.Count(c => !(bool)c["ok"]);
        var report = new Dictionary<string, object>
        {
            ["ok"] = failed == 0,
            ["total"] = checks.Count,
            ["passed"] = checks.Count - failed,
            ["failed"] = failed,
            ["results"] = checks,
            ["userDir"] = paths.UserDir,
            ["contentDir"] = paths.ContentDir
        };

        try
        {
            outputPath ??= Path.Combine(paths.BaseDir, "hosttest.json");
            var directory = Path.GetDirectoryName(outputPath);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            File.WriteAllText(outputPath, JsonSerializer.Serialize(report), new UTF8Encoding(false));

            var lines = new StringBuilder();
            lines.AppendLine("Host self-test");
            lines.AppendLine("ok: " + (failed == 0));
            lines.AppendLine("total: " + checks.Count + ", failed: " + failed);
            lines.AppendLine();
            foreach (var check in checks)
            {
                lines.AppendLine(((bool)check["ok"] ? "PASS  " : "FAIL  ") + check["name"]);
                var detail = (string)check["detail"];
                if (!string.IsNullOrWhiteSpace(detail)) lines.AppendLine("      " + detail.Replace("\n", "\n      "));
            }
            File.WriteAllText(Path.ChangeExtension(outputPath, ".log"), lines.ToString(), new UTF8Encoding(false));
        }
        catch (Exception exception)
        {
            log.Error(exception, "hosttest report");
        }

        log.Info("Host self-test: " + (checks.Count - failed) + "/" + checks.Count + " passed");
        return failed == 0 ? 0 : 1;
    }

    private static byte[] BuildDataArchive(string prefix, byte[] nestedOpponent)
    {
        using var memory = new MemoryStream();
        using (var archive = new ZipArchive(memory, ZipArchiveMode.Create, true))
        {
            Write(archive, "data/" + prefix + ".toml", "[[items]]\nname = \"HostTest\"\n");
            Write(archive, "Wallpapers/" + prefix + ".png", TinyPng());
            Write(archive, "Avatars/" + prefix + ".png", TinyPng());
            Write(archive, "custom_opponents/" + prefix + "_opponent.zip", nestedOpponent);
            Write(archive, "../escaped_" + prefix + ".toml", "[[items]]\nname = \"Escape\"\n");
        }
        return memory.ToArray();
    }

    private static byte[] BuildOpponentZip(string name, string avatarName)
    {
        using var memory = new MemoryStream();
        using (var archive = new ZipArchive(memory, ZipArchiveMode.Create, true))
        {
            var toml = "[opponent]\n" +
                       "name = \"" + name + "\"\n" +
                       "faction = \"Frontier\"\n" +
                       "suit = \"Ceramic Wanderer\"\n" +
                       "suit_level = 12\n" +
                       "weapon = \"HK XM8\"\n" +
                       "weapon_level = 9\n" +
                       "container = \"Lunchbox Container\"\n" +
                       "buffs = [\"Energy drink\", \"Painkiller\", \"Thermal tea\", \"Injector\"]\n" +
                       "cause = \"Head wound\"\n" +
                       "avatar_image = \"" + avatarName + "\"\n";
            Write(archive, "opponent.toml", toml);
            Write(archive, avatarName, TinyPng());
        }
        return memory.ToArray();
    }

    private static string BuildOpponentPayload(string name, string avatarName)
    {
        var toml = "[opponent]\n" +
                   "name = \"" + name + "\"\n" +
                   "faction = \"Mercenaries\"\n" +
                   "suit = \"Worn Centurion\"\n" +
                   "suit_level = 10\n" +
                   "weapon = \"AK-203\"\n" +
                   "weapon_level = 10\n" +
                   "container = \"Hive Container\"\n" +
                   "buffs = [\"Energy drink\", \"Painkiller\", \"Thermal tea\", \"Injector\"]\n" +
                   "cause = \"Torso trauma\"\n" +
                   "avatar_image = \"" + avatarName + "\"\n";
        return JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["name"] = name,
            ["toml"] = toml,
            ["avatarFileName"] = avatarName,
            ["avatarBase64"] = Convert.ToBase64String(TinyPng())
        });
    }

    private static byte[] BuildSoundpackZip(string name)
    {
        using var memory = new MemoryStream();
        using (var archive = new ZipArchive(memory, ZipArchiveMode.Create, true))
        {
            Write(archive, "soundpack.toml",
                "name = \"" + name + "\"\n\n[sounds]\nbutton_click = \"click.opus\"\nenemy_spawn = \"spawn.opus\"\nreport_success = \"report.opus\"\n");
            Write(archive, "click.opus", new byte[] { 0x4F, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00 });
            Write(archive, "spawn.opus", new byte[] { 0x4F, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00 });
            Write(archive, "report.opus", new byte[] { 0x4F, 0x67, 0x67, 0x53, 0x00, 0x02, 0x00, 0x00 });
        }
        return memory.ToArray();
    }

    private static void Write(ZipArchive archive, string path, string text)
    {
        Write(archive, path, Encoding.UTF8.GetBytes(text));
    }

    private static void Write(ZipArchive archive, string path, byte[] bytes)
    {
        var entry = archive.CreateEntry(path, CompressionLevel.Optimal);
        using var stream = entry.Open();
        stream.Write(bytes, 0, bytes.Length);
    }

    internal static byte[] TinyPng()
    {
        return Convert.FromBase64String(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==");
    }
}

