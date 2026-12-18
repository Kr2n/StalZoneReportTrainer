using System;
using System.Threading;
using System.Windows;
using System.Windows.Threading;

namespace ReportTrainer;

public partial class App : Application
{
    private Mutex _singleInstanceMutex;
    private Logger _log;

    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        var options = StartupOptions.Parse(e.Args);

        if (!options.IsAutomation && !options.MultipleInstances)
        {
            _singleInstanceMutex = new Mutex(true, @"Local\StalZoneReportTrainer", out var created);
            if (!created)
            {
                MessageBox.Show("StalZone Report Trainer уже запущен.", "Report Trainer",
                    MessageBoxButton.OK, MessageBoxImage.Information);
                Shutdown(0);
                return;
            }
        }

        AppPaths paths;
        try
        {
            paths = AppPaths.Create(options);
            paths.EnsureDirectories();
        }
        catch (Exception exception)
        {
            MessageBox.Show("Не удалось подготовить папки приложения:\n" + exception.Message,
                "Report Trainer", MessageBoxButton.OK, MessageBoxImage.Error);
            Shutdown(1);
            return;
        }

        _log = new Logger(paths);
        _log.Info("Запуск. " + paths.Describe() + " args=" + string.Join(' ', e.Args));

        if (options.Diag)
        {
            ShutdownMode = ShutdownMode.OnExplicitShutdown;
            var target = options.DiagOut ?? System.IO.Path.Combine(paths.BaseDir, "diag.txt");
            try
            {
                System.IO.File.WriteAllText(target,
                    paths.DiagnosticsText() + Environment.NewLine +
                    "log: " + _log.LogFilePath + Environment.NewLine +
                    "args: " + string.Join(' ', e.Args) + Environment.NewLine,
                    new System.Text.UTF8Encoding(false));
                _log.Info("Диагностика записана в " + target);
            }
            catch (Exception exception)
            {
                _log.Error(exception, "diag");
            }
            Shutdown(0);
            return;
        }

        DispatcherUnhandledException += OnUnhandledException;
        AppDomain.CurrentDomain.UnhandledException += (_, args) =>
        {
            _log?.Error(args.ExceptionObject as Exception ?? new Exception("Unknown unhandled error"), "AppDomain");
        };

        var library = new ContentLibrary(paths, _log);
        try
        {
            library.EnsureDefaults();
        }
        catch (Exception exception)
        {
            _log.Error(exception, "EnsureDefaults");
        }

        if (options.HostTest)
        {
            ShutdownMode = ShutdownMode.OnExplicitShutdown;
            var code = HostSelfTest.Run(paths, library, _log,
                options.HostTestOut ?? System.IO.Path.Combine(paths.BaseDir, "hosttest.json"));
            Shutdown(code);
            return;
        }

        var window = new MainWindow(paths, library, _log, options);
        MainWindow = window;
        window.Show();
    }

    private void OnUnhandledException(object sender, DispatcherUnhandledExceptionEventArgs e)
    {
        _log?.Error(e.Exception, "Unhandled dispatcher exception");
        MessageBox.Show(
            "Произошла непредвиденная ошибка.\n\n" + e.Exception.Message +
            "\n\nПодробности записаны в журнал:\n" + (_log?.LogFilePath ?? "(журнал недоступен)"),
            "Report Trainer", MessageBoxButton.OK, MessageBoxImage.Error);
        e.Handled = true;
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _log?.Info("Завершение работы, код " + e.ApplicationExitCode);
        _singleInstanceMutex?.Dispose();
        base.OnExit(e);
    }
}
