# StalZone Report Trainer

<p align="center">
  <img src="source/assets/ReportTrainer-logo.png" alt="StalZone Report Trainer" width="100%">
</p>

<p align="center">
  <img alt="Windows 10/11" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D6">
  <img alt=".NET 8" src="https://img.shields.io/badge/.NET-8-512BD4">
</p>

Шуточный **desktop**-тренажёр отправки игровых жалоб: после экрана смерти нужно быстро открыть
жалобу, выбрать причину, при необходимости отметить блокировку, отправить её и возродиться.
Чем быстрее — тем лучше результат.

Это полноценная программа для Windows: тот же интерфейс, что был в браузерной версии, но данные
хранятся в обычных папках, настройки и статистика — в JSON-файлах, а окно не зависит от браузера.

![Главное меню](source/screenshots/menu.png)

## Скачать

Готовая версия (~1,5 МБ) лежит в разделе [Releases](../../releases). Скачайте архив, распакуйте
в любую папку и запустите `ReportTrainer.exe`.

Нужны **Windows 10/11 x64**, **.NET 8 Desktop Runtime (x64)** и
**Microsoft Edge WebView2 Runtime** (обычно уже установлен в Windows).

## Быстрый запуск

1. Установите [.NET 8 Desktop Runtime (x64)](https://dotnet.microsoft.com/en-us/download/dotnet/8.0).
2. Запустите `ReportTrainer.exe`.
3. Выберите **«Базовая тренировка»**, дождитесь экрана смерти и нажмите
   **«Сообщить о запрещённом ПО»**.

## Что лежит рядом с программой

В релизном архиве уже лежат:

- `ReportTrainer.exe` и `WebView2Loader.dll` — сама игра;
- `UserData/Content/standard_pools.toml` — стартовые пулы;
- `UserData/Content/Avatars/` — 8 аватарок персонажей.

Остальные файлы появляются рядом при первом запуске:

| Путь | Назначение |
| --- | --- |
| `UserData/Content/data/*.toml` | причины жалоб, тексты меню, тема, подсказки |
| `UserData/Content/Wallpapers/` | обои |
| `UserData/Content/soundpacks/Default/` | стандартный пак звуков |
| `UserData/Content/custom_opponents/` | кастомные противники (ZIP с аватаром внутри) |
| `UserData/Content/Avatars/` | аватарки; их можно менять и добавлять в пул |
| `UserData/Content/standard_pools.toml` | пулы имён, фракций, оружия, костюмов, контейнеров, баффов и аватаров |
| `UserData/cache/`, `app.log`, `settings.json`, `profile.json` | кэш, журнал, настройки и статистика |

Все стандартные данные, кроме аватарок, игра создаёт при первом запуске из встроенных ресурсов.
`UserData` всегда лежит рядом с exe; если папка недоступна для записи (например, программа
в `Program Files`), она переносится в `%APPDATA%\ReportTrainer`. Файлы `settings.json`,
`profile.json`, `app.log` и папка `cache` — личные, их не нужно передавать другим.

## Игровые возможности

- **Базовая тренировка** с настройкой отсчёта перед стартом, задержки возрождения и положения
  таймера. После смерти нужно успеть открыть жалобу, выбрать причину, при необходимости отметить
  блокировку и отправить её за 30 секунд — иначе попытка провалена.
- **Кастомные спидраны**: своё название, длительность отсчёта, обязательность блокировки и
  собственный список разрешённых причин жалоб.
- **Противники**: случайный собирается из пулов (имена, фракции, оружие, костюмы, контейнеры,
  баффы, аватары), либо можно создать кастомного противника с несколькими сборками, выбором
  «Случайный»/«По шансам», приоритетом и своим аватаром. Стартовые пулы уже заполнены:
  356 оружия, 134 костюма, 32 контейнера, 109 баффов, 23 имени, 6 фракций и 8 аватаров.
- **Качество и заточка**: шесть уровней качества (Отмычка, Новичок, Сталкер, Ветеран, Мастер,
  Легенда); заточка 0–15 есть у оружия и костюмов, у контейнеров и баффов — только качество.
- **Профиль и результаты**: история попыток, лучший и средний результат, разница с рекордом,
  экран «Детали боя».

## Сборка из исходников

Собрать программу можно самому — понадобится [.NET 8 SDK](https://dotnet.microsoft.com/download)
и доступ к NuGet (пакет `Microsoft.Web.WebView2`).

В PowerShell из корня репозитория:

```powershell
dotnet publish source\src\ReportTrainer.csproj -c Release -r win-x64 --self-contained false `
  -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=false -p:DebugType=None `
  --nologo -o dist
```

В папке `dist` появятся `ReportTrainer.exe` и `WebView2Loader.dll`. Аватарки в exe не вшиты,
поэтому скопируйте их в папку игры:

```powershell
New-Item -ItemType Directory -Force dist\UserData\Content\Avatars | Out-Null
Copy-Item source\assets\avatars\*.webp dist\UserData\Content\Avatars
```

После этого запустите `dist\ReportTrainer.exe` — пулы, тексты, звуки и обои игра создаст при
первом запуске сама. На компьютере, где запускается игра, по-прежнему нужны .NET 8 Desktop
Runtime и WebView2 Runtime.

## Источник данных предметов

Стартовые пулы оружия, костюмов, контейнеров и баффов собраны из
[EXBO-Studio/stalzone-database](https://github.com/EXBO-Studio/stalzone-database)
(Apache License 2.0). Названия и ранги предметов принадлежат игре StalZone.

## Если что-то пошло не так

- **При запуске ошибка WebView2 `Catastrophic failure (0x8000FFFF)`.** Скорее всего, программа
  запущена не из Проводника, а из какой-то ограниченной среды. Закройте окно и откройте
  `ReportTrainer.exe` двойным кликом в Проводнике Windows.
- **Окно не появилось.** Загляните в `UserData\app.log` рядом с exe (или в
  `%APPDATA%\ReportTrainer\app.log`, если папка `UserData` недоступна) — там обычно написано,
  что случилось.
- **Нет звука.** Проверьте, что в «Настройки → Звук» выбрана не нулевая громкость и нужный пак
  звуков.
- **Что-то сломалось с данными.** В «Настройки → Данные → Сбросить всё» вернутся стандартные
  пулы, тексты, звуки и обои. Ваши аватарки из `UserData/Content/Avatars` останутся на месте.
- **SmartScreen или антивирус ругается на exe.** Для программы без цифровой подписи это обычное
  дело: нажмите «Подробнее» → «Выполнить всё равно». Если не хотите запускать готовый exe,
  проект можно собрать самому из исходников.
- **Не открывается папка.** Такое бывает в ограниченных средах — просто откройте `UserData`
  вручную рядом с exe.
- **Хочется начать с чистого листа.** Удалите папку `UserData` рядом с exe (или нажмите
  «Сбросить всё» в настройках).

## Скриншоты

![Главное меню](source/screenshots/menu.png)
![Экран смерти](source/screenshots/death.png)
![Жалоба](source/screenshots/report.png)
![Итог попытки](source/screenshots/result.png)
![Параметры тренировки](source/screenshots/training-settings.png)
![Настройки — внешний вид](source/screenshots/settings.png)
![Настройки — звук](source/screenshots/settings-sound.png)
![Настройки — данные](source/screenshots/settings-data.png)
![Пулы — имена](source/screenshots/standard.png)
![Пулы — оружие](source/screenshots/standard-weapons.png)
![Пулы — костюмы](source/screenshots/standard-suits.png)
![Кастомные противники](source/screenshots/opponents.png)
![Сборки противника](source/screenshots/create-opponent.png)
![Своя сборка](source/screenshots/custom-loadout.png)
![Новый спидран](source/screenshots/create-run.png)
![Список спидранов](source/screenshots/runs.png)
![Подтверждение](source/screenshots/dialog.png)

## Дисклеймер

Это фанатский проект, не связанный с EXBO Studio и не одобренный ею. Все права на StalZone,
торговую марку, названия предметов, логотипы и игровые материалы принадлежат EXBO Studio.
Проект некоммерческий, сделан ради шутки и не взаимодействует с игрой.
