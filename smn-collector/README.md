# MeteoItuzaingo SMN Collector (prototype)

Automatic, zero-dependency fallback collector. It uses SQLite, a single-instance lock, bounded HTTPS acquisition, persistent cooldown and an outbox. IFRC, direct SMN and transport are disabled in the example configuration. The selected production architecture is direct Worker-to-IFRC, so this collector is not installed on the EMA computer and its outbox is intentionally not delivered anywhere.

Offline validation: copy `config.example.json` to a temporary `config.json`, then run `python collector.py --config config.json --offline <preserved-ifrc-response.json>`.

Future Windows precheck (does not install anything): `Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,OSArchitecture` and `py -0p`. If later authorized, use a dedicated directory and Task Scheduler with “Do not start a new instance”; do not alter Cumulus or WeatherCloud.
