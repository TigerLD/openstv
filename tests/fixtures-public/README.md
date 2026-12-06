# Публичные образцы SOR

Эти файлы **не входят** в репозиторий: они распространяются под GPL-3.0 и
LGPL-3.0, а OpenSTV — под MIT. CI скачивает их заново, а локальные тесты
пропускаются, если файлов нет. Каталог `*.sor` исключён из git, поэтому
случайно закоммитить образцы нельзя.

## Bellcore 1.0 (pyOTDR, GPL-3.0)

- https://github.com/sid5432/pyOTDR/blob/master/data/demo_ab.sor
- https://github.com/sid5432/pyOTDR/blob/master/data/M200_Sample_005_S13.sor

`tests/public-v1.test.mjs` сверяет с ними чтение v1. Источник:
https://github.com/sid5432/pyOTDR (Copyright (c) Sidney Li and contributors,
GPL-3.0).

## Bellcore 2.0 и варианты CRC (otdrs, LGPL-3.0)

- `example1-noyes-ofl280.sor` — Noyes, CRC-16/CCITT-FALSE (init `0xFFFF`);
- `example3-anritsu-accessmastermt9085.sor` — Anritsu, CRC-16/XMODEM (init `0x0000`);
- `example1-noyes-ofl280-fastreporter-save.sor` — тот же Noyes после
  пересохранения FileReporter; CRC не подтверждена (вендорская);
- `example2-exfo-maxtester730c.sor`,
  `example4-exfo-ftb4ftbx730c-mfdgainer-1310nm.sor`,
  `example4-exfo-ftb4ftbx730c-mfdgainer-1550nm.sor`,
  `example5-exfo-rtu2ftbx735c-sm7r-ea-hrd.sor` — EXFO, CRC не подтверждена
  ни одним из двух вариантов (вендорская).

Исходники: https://github.com/JamesHarrison/otdrs/tree/main/data
(Copyright (c) James Harrison and contributors, LGPL-3.0).
`tests/public-crc.test.mjs` проверяет определение варианта и запись с его
сохранением; для EXFO ожидается «CRC не подтверждена», а не «повреждён».
