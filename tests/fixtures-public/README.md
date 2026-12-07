# Публичные образцы SOR

Эти файлы **не входят** в репозиторий: они распространяются под GPL-3.0,
LGPL-3.0, BSD-2-Clause и Apache-2.0, а OpenSTV — под MIT. CI скачивает их
заново, а локальные тесты пропускаются, если файлов нет. Каталог `*.sor`
исключён из git, поэтому случайно закоммитить образцы нельзя.

## Bellcore 1.0 (pyOTDR, GPL-3.0)

- https://github.com/sid5432/pyOTDR/blob/master/data/demo_ab.sor
- https://github.com/sid5432/pyOTDR/blob/master/data/M200_Sample_005_S13.sor

`tests/public-v1.test.mjs` сверяет с ними чтение v1. Источник:
https://github.com/sid5432/pyOTDR (Copyright (c) Sidney Li and contributors,
GPL-3.0).

## Bellcore 2.0 и варианты CRC (otdrs, LGPL-3.0)

- `example1-noyes-ofl280.sor` — Noyes, CRC-16/CCITT-FALSE (init `0xFFFF`);
- `example3-anritsu-accessmastermt9085.sor` — Anritsu, CRC-16/XMODEM
  (init `0x0000`);
- `example1-noyes-ofl280-fastreporter-save.sor` — тот же Noyes после
  пересохранения FileReporter; CRC пересчитана по варианту EXFO;
- `example2-exfo-maxtester730c.sor`,
  `example4-exfo-ftb4ftbx730c-mfdgainer-1310nm.sor`,
  `example4-exfo-ftb4ftbx730c-mfdgainer-1550nm.sor`,
  `example5-exfo-rtu2ftbx735c-sm7r-ea-hrd.sor` — EXFO: CRC-16 с init
  `0x2226` по байтам до начала блока Cksum (без заголовка `Cksum\0`).

Исходники: https://github.com/JamesHarrison/otdrs/tree/main/data
(Copyright (c) James Harrison and contributors, LGPL-3.0).

## Bellcore 2.0: приборы из otdrparser (BSD-2-Clause)

- `1310_0001.sor`, `1310_0002.sor`, `1310_0045.sor`, `1310_0046.sor` —
  Anritsu, CRC-16/XMODEM;
- `issue14.sor`, `issue15a.sor`, `issue15b.sor` — Anritsu, XMODEM; в них
  число точек в DataPts (38029) больше, чем в FxdParams (37503), поэтому у
  файлов `integrity: "warnings"` (код `points`), а не `broken`;
- `example.sor` — ещё один EXFO-файл;
- `otdr1.sor` … `otdr7.sor` — FiberCloud FC3200: поле CRC равно `0x0000`,
  то есть прибор её не записывает. У `otdr1.sor` после последнего блока есть
  103 байта, поэтому `integrity: "warnings"` (код `trailing`);
- `sample1310_lowDR.sor` — Optix OPXOTDR: CRC не совпадает ни с одним
  известным вариантом, `checksumState: "unverified"`, но структура в порядке.

Исходники: https://github.com/mjuenema/otdrparser/tree/master/tests
(Copyright (c) 2023 Markus Juenemann, BSD-2-Clause).

## Bellcore 2.0: Wavetek/JDSU/Viavi и VanGuard (OTDRFile, Apache-2.0)

- `Dem013je.sor`, `Dem013jo.sor`, `Dem015je.sor`, `Dem015je-jo.sor`,
  `Dem015jo.sor`, `Dem023je.sor`, `Dem023jo.sor`, `Dem025je.sor`,
  `Dem025jo.sor` — Wavetek/JDSU/Viavi MTS 5100. Блок `LnkParams` объявлен в
  Map с размером 0, тела и имени в теле нет; кроме стандартных блоков есть
  вендорские `WaveMTSParams`, `WavetekTwoMTS`, `WavetekThreeMTS`,
  `WavetekFour4MTS`, `JDSUEvenementsMTS`, `BlocOtdrPrivate`,
  `ViaviExtraInfoSignatureBlock`. CRC вендорская, ни один известный вариант
  не совпал: `checksumState: "unverified"`, `integrity: "warnings"` (код
  `empty-block`).
- `A-B.1310.500nS.50Km.sor` — эмулятор VanGuard OTDR, 200000 точек; поле CRC
  равно `0x0000`, `checksumState: "not-written"`.

Исходники: https://github.com/BaldrAI/OTDRFile/tree/master/BaldrAI.OpenOTDR.OTDRFileTests/TestData/SORFiles
(Copyright (c) BaldrAI, Apache-2.0). `tests/public-vendor-blocks.test.mjs`
проверяет разбор, пустой `LnkParams`, сохранение вендорских блоков при правке
и отсутствие записанной CRC.

`tests/public-crc.test.mjs` проверяет определение варианта, структурную
целостность и запись с сохранением варианта: для CCITT-FALSE, XMODEM и EXFO
правка даты меняет 4 байта даты и 2 байта CRC, для FC3200 — только 4 байта,
поле остаётся `0x0000`. Неизвестная CRC не считается повреждением.
