using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using System.Windows;
using Microsoft.Web.WebView2.Core;

namespace ReportTrainer;

public partial class MainWindow : Window
{
    private const string AppOrigin = "https://app.local";

    private readonly AppPaths _paths;
    private readonly ContentLibrary _library;
    private readonly Logger _log;
    private readonly StartupOptions _options;

    private CoreWebView2Environment _environment;
    private NativeBridge _bridge;
    private bool _fullscreen;
    private WindowStyle _savedStyle;
    private WindowState _savedState;
    private ResizeMode _savedResize;
    private TaskCompletionSource<string> _selfTestCompletion;
    private string _selfTestJson;

    public MainWindow(AppPaths paths, ContentLibrary library, Logger log, StartupOptions options)
    {
        InitializeComponent();
        _paths = paths;
        _library = library;
        _log = log;
        _options = options;

        WebView.DefaultBackgroundColor = System.Drawing.Color.FromArgb(255, 5, 3, 4);

        if (!string.IsNullOrWhiteSpace(options.ScreenshotDir))
        {
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            WindowStartupLocation = WindowStartupLocation.Manual;
            Width = 1280;
            Height = 720;
            Left = 0;
            Top = 0;
            ShowInTaskbar = false;
            Topmost = true;
        }

        Loaded += OnLoaded;
        Closing += (_, _) => _log.Info("Окно закрывается");
    }

    private async void OnLoaded(object sender, RoutedEventArgs e)
    {
        try
        {
            // Avatars are not embedded: automation modes on a fresh user-data folder
            // need at least one avatar file to exercise opponent creation and screenshots.
            if (_options.SelfTest || !string.IsNullOrWhiteSpace(_options.ScreenshotDir))
            {
                try
                {
                    Directory.CreateDirectory(_paths.AvatarWriteDir);
                    if (Directory.GetFiles(_paths.AvatarWriteDir, "*", SearchOption.TopDirectoryOnly).Length == 0)
                    {
                        File.WriteAllBytes(Path.Combine(_paths.AvatarWriteDir, "avatar_test.png"), HostSelfTest.TinyPng());
                    }
                }
                catch { /* ignore */ }
            }

            await InitializeWebViewAsync();

            if (_options.SelfTest)
            {
                await RunSelfTestAsync();
            }
            else if (!string.IsNullOrWhiteSpace(_options.ScreenshotDir))
            {
                await RunScreenshotsAsync();
            }
        }
        catch (Exception exception)
        {
            _log.Error(exception, "MainWindow.OnLoaded");
            if (_options.IsAutomation)
            {
                try
                {
                    var outPath = _options.SelfTestOut ?? Path.Combine(_paths.BaseDir, "selftest.json");
                    File.WriteAllText(outPath,
                        "{\"ok\":false,\"message\":\"WebView2 не запустился: " +
                        exception.Message.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"}",
                        new UTF8Encoding(false));
                }
                catch { /* ignore */ }
                Application.Current.Shutdown(2);
                return;
            }
            var diagnosticsPath = Path.Combine(_paths.BaseDir, "startup-error.txt");
            try
            {
                File.WriteAllText(diagnosticsPath,
                    _paths.DiagnosticsText() + Environment.NewLine + Environment.NewLine + exception,
                    new UTF8Encoding(false));
            }
            catch { /* ignore */ }

            var hint = string.Empty;
            if (!AppPaths.CanCreateNamedPipe())
            {
                hint = "\n\nПохоже, программа запущена в ограниченной среде (песочнице): " +
                       "WebView2 не может создать служебные каналы. Закройте это окно и запустите " +
                       "ReportTrainer.exe двойным щелчком из Проводника Windows.";
            }
            else
            {
                hint = "\n\nЕсли игра запущена из панели/песочницы, закройте окно и запустите " +
                       "ReportTrainer.exe двойным щелчком из Проводника Windows.";
            }
            if (_paths.UserDirFallback)
            {
                hint += "\n\nПапка UserData рядом с программой недоступна для записи, " +
                        "поэтому данные сохраняются в:\n" + _paths.UserDir;
            }

            MessageBox.Show(this,
                "Не удалось запустить интерфейс.\n\n" + exception.Message + hint +
                "\n\nЖурнал: " + _log.LogFilePath +
                "\nДиагностика: " + diagnosticsPath,
                "StalZone Report Trainer — ошибка запуска", MessageBoxButton.OK, MessageBoxImage.Error);
            Application.Current.Shutdown(1);
        }
    }

    private async Task InitializeWebViewAsync()
    {
        _log.Info("Инициализация WebView2, user data: " + _paths.WebViewDataDir);
        var environmentOptions = new CoreWebView2EnvironmentOptions
        {
            AdditionalBrowserArguments = "--autoplay-policy=no-user-gesture-required"
        };
        _environment = await CoreWebView2Environment.CreateAsync(null, _paths.WebViewDataDir, environmentOptions);
        await WebView.EnsureCoreWebView2Async(_environment);

        var core = WebView.CoreWebView2;
        core.Settings.IsStatusBarEnabled = false;
        core.Settings.IsZoomControlEnabled = false;
        core.Settings.AreBrowserAcceleratorKeysEnabled = false;
        core.Settings.AreDefaultContextMenusEnabled = false;
        core.Settings.AreDefaultScriptDialogsEnabled = !_options.IsAutomation;
        core.Settings.IsScriptEnabled = true;
        core.Settings.IsWebMessageEnabled = true;
        core.Settings.IsGeneralAutofillEnabled = false;
        core.Settings.IsPasswordAutosaveEnabled = false;
        core.Settings.AreDevToolsEnabled = _options.DevTools;

        core.ProcessFailed += (_, args) =>
        {
            _log.Error("WebView2 ProcessFailed: " + args.ProcessFailedKind);
        };

        core.NewWindowRequested += (_, args) =>
        {
            args.Handled = true;
            var uri = args.Uri;
            if (Uri.TryCreate(uri, UriKind.Absolute, out var parsed) &&
                (parsed.Scheme == Uri.UriSchemeHttp || parsed.Scheme == Uri.UriSchemeHttps))
            {
                try { Process.Start(new ProcessStartInfo { FileName = uri, UseShellExecute = true }); } catch { /* ignore */ }
            }
        };

        core.WebResourceRequested += OnWebResourceRequested;
        core.AddWebResourceRequestedFilter(AppOrigin + "/*", CoreWebView2WebResourceContext.All);

        _bridge = new NativeBridge(_paths, _library, _log, this, _options.SelfTestOut, ToggleFullscreen);
        _bridge.SelfTestReported += OnSelfTestReported;
        core.AddHostObjectToScript("native", _bridge);

        core.NavigationCompleted += (_, args) =>
        {
            if (args.IsSuccess)
            {
                Splash.Visibility = Visibility.Collapsed;
                _log.Info("Страница загружена: " + AppOrigin);
            }
            else
            {
                _log.Error("NavigationCompleted error: " + args.WebErrorStatus);
            }
        };

        core.Navigate(AppOrigin + "/index.html");

        var readyTask = WaitForAppAsync(core);
        var completed = await Task.WhenAny(readyTask, Task.Delay(TimeSpan.FromSeconds(45)));
        if (completed != readyTask || !await readyTask)
        {
            throw new InvalidOperationException("Интерфейс не сообщил о готовности за 45 секунд. Проверьте журнал: " + _log.LogFilePath);
        }
        Splash.Visibility = Visibility.Collapsed;
        _log.Info("Приложение готово");
    }

    private static async Task<bool> WaitForAppAsync(CoreWebView2 core)
    {
        for (var attempt = 0; attempt < 450; attempt++)
        {
            try
            {
                var value = await core.ExecuteScriptAsync("window.__appReady === true");
                if (value == "true") return true;
            }
            catch (Exception)
            {
                // Navigation might still be in progress.
            }
            await Task.Delay(100);
        }
        return false;
    }

    // --- static content ------------------------------------------------------

    private void OnWebResourceRequested(object sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        try
        {
            var uri = new Uri(e.Request.Uri);
            var path = Uri.UnescapeDataString(uri.AbsolutePath);
            if (string.IsNullOrEmpty(path) || path == "/") path = "/index.html";

            if (path.StartsWith("/files/", StringComparison.OrdinalIgnoreCase))
            {
                var relative = path.Substring("/files/".Length);
                ServeFromRoots(e, relative, new[] { _paths.ContentDir });
                return;
            }
            if (path.StartsWith("/user/", StringComparison.OrdinalIgnoreCase))
            {
                var relative = path.Substring("/user/".Length);
                ServeFromRoots(e, relative, new[] { _paths.UserDir });
                return;
            }

            if (path == "/favicon.ico")
            {
                ServeBytes(e, EmbeddedAssets.ReadAllBytes("web/favicon.ico"), "image/x-icon", e.Request.Method);
                return;
            }

            var resource = "web" + path.Replace('\\', '/');
            if (EmbeddedAssets.Exists(resource))
            {
                var bytes = EmbeddedAssets.ReadAllBytes(resource);
                ServeBytes(e, bytes, MimeFor(path), e.Request.Method);
                return;
            }

            Respond(e, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"), e.Request.Method);
        }
        catch (Exception exception)
        {
            _log.Error(exception, "WebResourceRequested " + e.Request.Uri);
            try
            {
                Respond(e, 500, "Internal Server Error", "text/plain; charset=utf-8",
                    Encoding.UTF8.GetBytes("Internal error"), e.Request.Method);
            }
            catch { /* ignore */ }
        }
    }

    private void ServeFromRoots(CoreWebView2WebResourceRequestedEventArgs e, string relative, string[] roots)
    {
        if (string.IsNullOrWhiteSpace(relative) || relative.Contains("..", StringComparison.Ordinal))
        {
            Respond(e, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"), e.Request.Method);
            return;
        }
        foreach (var root in roots)
        {
            if (!Directory.Exists(root)) continue;
            var candidate = Path.GetFullPath(Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar)));
            if (!AppPaths.IsUnder(candidate, root)) continue;
            if (!File.Exists(candidate)) continue;
            var bytes = File.ReadAllBytes(candidate);
            ServeBytes(e, bytes, MimeFor(candidate), e.Request.Method);
            return;
        }
        _log.Warn("Файл не найден: " + relative);
        Respond(e, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"), e.Request.Method);
    }

    private void ServeBytes(CoreWebView2WebResourceRequestedEventArgs e, byte[] bytes, string mime, string method)
    {
        Respond(e, 200, "OK", mime, bytes, method);
    }

    private void Respond(CoreWebView2WebResourceRequestedEventArgs e, int status, string reason, string mime, byte[] bytes, string method)
    {
        var headers = new StringBuilder();
        headers.Append("Content-Type: ").Append(mime).Append("\r\n");
        headers.Append("Cache-Control: no-cache\r\n");
        headers.Append("Access-Control-Allow-Origin: *\r\n");

        if (status == 200 && bytes.Length > 0)
        {
            var rangeHeader = e.Request.Headers.Contains("Range") ? e.Request.Headers.GetHeader("Range") : null;
            var range = ParseRange(rangeHeader, bytes.Length);
            if (range.HasValue)
            {
                var (start, end) = range.Value;
                var slice = new byte[end - start + 1];
                Array.Copy(bytes, start, slice, 0, slice.Length);
                headers.Append("Content-Range: bytes ").Append(start).Append('-').Append(end).Append('/').Append(bytes.Length).Append("\r\n");
                headers.Append("Accept-Ranges: bytes\r\n");
                headers.Append("Content-Length: ").Append(slice.Length).Append("\r\n");
                e.Response = _environment.CreateWebResourceResponse(new MemoryStream(slice), 206, "Partial Content", headers.ToString());
                return;
            }
            headers.Append("Accept-Ranges: bytes\r\n");
        }

        headers.Append("Content-Length: ").Append(bytes.Length).Append("\r\n");
        var body = string.Equals(method, "HEAD", StringComparison.OrdinalIgnoreCase) ? new byte[0] : bytes;
        e.Response = _environment.CreateWebResourceResponse(new MemoryStream(body), status, reason, headers.ToString());
    }

    private static (int start, int end)? ParseRange(string header, int length)
    {
        if (string.IsNullOrWhiteSpace(header) || length <= 0) return null;
        var value = header.Trim();
        if (!value.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase)) return null;
        value = value.Substring(6).Split(',')[0].Trim();
        var dash = value.IndexOf('-');
        if (dash < 0) return null;
        var startText = value.Substring(0, dash);
        var endText = value.Substring(dash + 1);
        if (startText.Length == 0) return null;
        if (!int.TryParse(startText, out var start)) return null;
        var end = length - 1;
        if (endText.Length > 0 && int.TryParse(endText, out var parsedEnd)) end = Math.Min(parsedEnd, length - 1);
        if (start < 0 || start >= length || end < start) return null;
        return (start, end);
    }

    private static string MimeFor(string path)
    {
        return Path.GetExtension(path).ToLowerInvariant() switch
        {
            ".html" or ".htm" => "text/html; charset=utf-8",
            ".css" => "text/css; charset=utf-8",
            ".js" or ".mjs" => "text/javascript; charset=utf-8",
            ".json" => "application/json; charset=utf-8",
            ".toml" or ".txt" or ".md" => "text/plain; charset=utf-8",
            ".svg" => "image/svg+xml",
            ".png" => "image/png",
            ".jpg" or ".jpeg" => "image/jpeg",
            ".bmp" => "image/bmp",
            ".webp" => "image/webp",
            ".gif" => "image/gif",
            ".avif" => "image/avif",
            ".webm" => "video/webm",
            ".mp4" or ".m4v" => "video/mp4",
            ".ogv" => "video/ogg",
            ".ico" => "image/x-icon",
            ".opus" or ".ogg" or ".oga" => "audio/ogg",
            ".mp3" => "audio/mpeg",
            ".wav" => "audio/wav",
            ".m4a" => "audio/mp4",
            _ => "application/octet-stream"
        };
    }

    // --- window --------------------------------------------------------------

    public void ToggleFullscreen()
    {
        if (!_fullscreen)
        {
            _savedStyle = WindowStyle;
            _savedState = WindowState;
            _savedResize = ResizeMode;
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            WindowState = WindowState.Maximized;
            _fullscreen = true;
        }
        else
        {
            WindowStyle = _savedStyle;
            ResizeMode = _savedResize;
            WindowState = _savedState;
            _fullscreen = false;
        }
    }

    // --- automation ----------------------------------------------------------

    private void OnSelfTestReported(string json)
    {
        _selfTestJson = json;
        _selfTestCompletion?.TrySetResult(json);
    }

    private async Task RunSelfTestAsync()
    {
        _log.Info("Старт self-test");
        _selfTestCompletion = new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        if (!string.IsNullOrEmpty(_selfTestJson)) _selfTestCompletion.TrySetResult(_selfTestJson);

        try
        {
            var probe = await WebView.CoreWebView2.ExecuteScriptAsync(
                "JSON.stringify({ready: window.__appReady === true, run: typeof window.runSelfTest, app: typeof window.__app})");
            _log.Info("Self-test probe: " + probe);
        }
        catch (Exception exception)
        {
            _log.Error(exception, "Self-test probe");
        }

        try
        {
            var started = await WebView.CoreWebView2.ExecuteScriptAsync(
                "window.__app.screens.menu(); setTimeout(function(){ try { window.runSelfTest(); } catch (e) { window.__app.state.errors.push(String(e)); } }, 80); 'started'");
            _log.Info("Self-test script: " + started);
        }
        catch (Exception exception)
        {
            _log.Error(exception, "Self-test start script");
        }

        var deadline = DateTime.UtcNow.AddSeconds(90);
        while (DateTime.UtcNow < deadline)
        {
            var step = await Task.WhenAny(_selfTestCompletion.Task, Task.Delay(10000));
            if (step == _selfTestCompletion.Task) break;
            try
            {
                var state = await WebView.CoreWebView2.ExecuteScriptAsync(
                    "JSON.stringify({screen: window.__app && window.__app.state.screen, running: window.__app && window.__app.state.selfTestRunning, errors: window.__app && window.__app.state.errors, applied: window.__app && window.__app.state.profile && window.__app.state.profile.attempts.length})");
                _log.Info("Self-test state: " + state);
            }
            catch (Exception exception)
            {
                _log.Warn("Self-test state failed: " + exception.Message);
            }
        }

        if (!_selfTestCompletion.Task.IsCompleted)
        {
            _log.Error("Self-test не завершился за 90 секунд");
            try
            {
                var state = await WebView.CoreWebView2.ExecuteScriptAsync(
                    "JSON.stringify({ready: window.__appReady, screen: window.__app && window.__app.state.screen, errors: window.__app && window.__app.state.errors})");
                _log.Error("JS state: " + state);
            }
            catch (Exception exception)
            {
                _log.Error(exception, "Self-test state dump");
            }
            WriteSelfTestFallback("timeout");
            Application.Current.Shutdown(3);
            return;
        }

        var json = await _selfTestCompletion.Task;
        var jsErrors = string.Empty;
        try
        {
            jsErrors = await WebView.CoreWebView2.ExecuteScriptAsync(
                "JSON.stringify(window.__app && window.__app.state.errors)");
            _log.Info("JS errors: " + jsErrors);
        }
        catch (Exception exception)
        {
            _log.Error(exception, "Self-test errors dump");
        }
        var ok = false;
        try
        {
            using var document = JsonDocument.Parse(json);
            ok = document.RootElement.TryGetProperty("ok", out var okElement) && okElement.GetBoolean();
        }
        catch (Exception exception)
        {
            _log.Error(exception, "Self-test JSON");
        }
        WriteSelfTestLog(json);
        _log.Info("Self-test завершён: " + (ok ? "OK" : "FAIL"));
        Application.Current.Shutdown(ok ? 0 : 1);
    }

    private void WriteSelfTestFallback(string reason)
    {
        try
        {
            var outPath = _options.SelfTestOut ?? Path.Combine(_paths.BaseDir, "selftest.json");
            File.WriteAllText(outPath, "{\"ok\":false,\"message\":\"" + reason + "\"}", new UTF8Encoding(false));
        }
        catch { /* ignore */ }
    }

    private void WriteSelfTestLog(string json)
    {
        try
        {
            var outPath = _options.SelfTestOut ?? Path.Combine(_paths.BaseDir, "selftest.json");
            var directory = Path.GetDirectoryName(outPath);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            File.WriteAllText(outPath, json, new UTF8Encoding(false));

            var logPath = Path.Combine(string.IsNullOrEmpty(directory) ? _paths.BaseDir : directory, "selftest.log");
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;
            var builder = new StringBuilder();
            builder.AppendLine("StalZone Report Trainer self-test");
            builder.AppendLine("ok: " + (root.TryGetProperty("ok", out var ok) && ok.GetBoolean()));
            if (root.TryGetProperty("total", out var total)) builder.AppendLine("total: " + total);
            if (root.TryGetProperty("passed", out var passed)) builder.AppendLine("passed: " + passed);
            if (root.TryGetProperty("failed", out var failed)) builder.AppendLine("failed: " + failed);
            builder.AppendLine();
            if (root.TryGetProperty("results", out var results) && results.ValueKind == JsonValueKind.Array)
            {
                foreach (var result in results.EnumerateArray())
                {
                    var name = result.TryGetProperty("name", out var n) ? n.GetString() : "?";
                    var testOk = result.TryGetProperty("ok", out var o) && o.GetBoolean();
                    var detail = result.TryGetProperty("detail", out var d) ? d.GetString() : string.Empty;
                    builder.AppendLine((testOk ? "PASS  " : "FAIL  ") + name);
                    if (!string.IsNullOrWhiteSpace(detail)) builder.AppendLine("      " + detail.Replace("\n", "\n      "));
                }
            }
            builder.AppendLine();
            builder.AppendLine("log: " + _log.LogFilePath);
            File.WriteAllText(logPath, builder.ToString(), new UTF8Encoding(false));
        }
        catch (Exception exception)
        {
            _log.Error(exception, "WriteSelfTestLog");
        }
    }

    private async Task RunScreenshotsAsync()
    {
        var directory = Path.GetFullPath(_options.ScreenshotDir);
        Directory.CreateDirectory(directory);
        _log.Info("Старт скриншотов в " + directory);
        if (_options.LightTheme)
        {
            await WebView.CoreWebView2.ExecuteScriptAsync("window.__app.setTheme('__light')");
            await Task.Delay(300);
        }
        var screens = new[]
        {
            "menu", "runs", "trainingSettings", "settingsAppearance", "dialogDemo", "settingsSound", "settingsStandard",
            "settingsStandardWeapons", "settingsStandardSuits", "settingsModes", "settingsOpponents", "settingsData", "createRun", "createOpponent", "customLoadout",
            "countdown", "death", "report", "sent", "result", "fight"
        };
        foreach (var screen in screens)
        {
            try
            {
                await WebView.CoreWebView2.ExecuteScriptAsync("window.__app.screens." + screen + "()");
                await Task.Delay(500);
                var target = Path.Combine(directory, screen + ".png");
                using var stream = new FileStream(target, FileMode.Create, FileAccess.Write, FileShare.None);
                await WebView.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, stream);
                _log.Info("Скриншот " + screen + " -> " + target);
            }
            catch (Exception exception)
            {
                _log.Error(exception, "Screenshot " + screen);
            }
        }
        Application.Current.Shutdown(0);
    }
}
