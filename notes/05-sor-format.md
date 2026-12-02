# 05 — Формат SOR: что реально в файлах

Разобрано на обезличенных образцах SOR (Bellcore 2.0). Реальные файлы приборов
в репозиторий не входят.

Источники полей: **С** — SR-4731/Bellcore (публичное описание формата);
**Ф** — проверено на обезличенных файлах приборов из `samples/`;
**Г** — гипотеза, закрытая автотестом (указан файл);
**П** — публичная реализация (pyOTDR/sor-reader) и её документация.

## Общая структура (v2)

```
Map\0 | u16 version (200) | u32 mapSize | u16 blockCount
      | entries...
entry = name\0 | u16 version (200) | u32 size
body  = name\0 | data...
```

- `size` — **полный** размер блока, включая имя и завершающий NUL
  (С; проверено Ф — `tests/blocks.test.mjs`).
- `mapSize` — полный размер блока Map (u32). В ранних редакциях этих заметок
  он ошибочно описывался как два поля `u16`; это ошибка: старшие 16 бит —
  продолжение того же u32, отдельного поля там нет (Ф — `tests/blocks.test.mjs`).
- `blockCount` включает сам Map (С, Ф).
- Тела блоков идут подряд сразу после Map; их начало = `mapSize` (С, Ф).
- Порядок в файле: GenParams, SupParams, FxdParams, KeyEvents, DataPts,
  OTDRUsrParams (необязательный), Cksum (Ф).
- Cksum — последние 2 байта файла; CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF)
  по всем байтам от 0 до начала CRC, **включая** `Cksum\0` и версию
  (С, Ф — `tests/blocks.test.mjs`, `tests/byteedit.test.mjs`).

## Версии формата

Поддерживается v2 (Bellcore 2.0): в файле есть блок Map с именами и размерами
блоков. Файлы v1 (Bellcore 1.0) не имеют Map и не хранят размеры блоков;
читатель для них не проверен ни на одном образце, поэтому такие файлы
отклоняются с сообщением «SOR v1 … не поддерживается»
(Г — `tests/errors.test.mjs`). Заявление о поддержке v1 из README убрано.

## GenParams (v2)

| Поле | Тип | Пример | Источник |
|---|---|---|---|
| language | 2 байта ASCII | `EN` | С |
| cable ID | cstr | `SM` | С+Ф |
| fiber ID | cstr | `32` | С+Ф |
| fiber type | u16 | 652 | С+Ф |
| wavelength | u16 | **1310** (см. ниже) | Ф+Г (`tests/writer.test.mjs`) |
| location A | cstr | `1km` | С+Ф |
| location B | cstr | `1m` | С+Ф |
| cable code / fiber type | cstr | ` ` | С+Ф |
| build condition | 2 байта | `NC` | С+Ф |
| user offset | i32 | 0 | С |
| user offset distance | i32 | 0 | С |
| operator | cstr | `Test Operator` | С+Ф |
| comment | cstr | | С+Ф |

## FxdParams

| Поле | Тип | Пример | Источник |
|---|---|---|---|
| date/time | u32 (unix) | 1729080358 | С+Ф |
| units | 2 байта | `km` | С+Ф |
| wavelength | u16 | **1310** | Ф+Г (`tests/writer.test.mjs`) |
| acquisition offset | i32 | 0 | С |
| acquisition offset distance | i32 | 0 | С (v2) |
| pulse width entries | u16 | 1 | С+Ф |
| pulse widths | u16 × n | 5 | С+Ф |
| sample spacing | u32 × 1e-8 мкс | 707565 → 0.00707565 мкс | С+Ф |
| number of data points | u32 | 1508 | С+Ф |
| index of refraction | u32 × 1e-5 | 146600 → 1.466 | С+Ф |
| backscatter | u16 × 0.1 дБ (со знаком −) | −79.4 | С+Ф |
| number of averages | u32 | 0 | С |
| averaging time | u16 × 0.1 с | 10 | С+Ф |
| range | u32 | | С+Ф |
| acquisition range distance | i32 | 20 (км) | С; смысл второго поля range — **гипотеза** |
| front panel offset | i32 | 0 | С |
| noise floor level | u16 | 65535 | Ф |
| noise floor scale | i16 | 1000 | Ф |
| power offset first point | u16 | 0 | С |
| loss threshold | u16 × 1e-3 | 1 | С |
| reflection threshold | u16 × −1e-3 | −1 | С |
| end-of-trace threshold | u16 × 1e-3 | | С |
| trace type | 2 байта | `ST` | С+Ф |
| X1..Y2 | i32 × 4 | | С |

### Единицы длины волны — важное расхождение

SR-4731 v2 требует хранить длину волны в **0.1 нм** (13100 для 1310 нм).
В разобранных файлах записано **1310**, то есть прибор пишет нанометры как есть.

Правило (Г, закрыто тестом `tests/writer.test.mjs`): если raw ≥ 8000 — это
0.1 нм (делим на 10), иначе — уже нм. Тест собирает оба варианта GenParams и
FxdParams и проверяет, что оба дают 1310 нм. `sor-reader` умножает на 0.1 без
такой проверки и выдаёт `131.0 nm`, что для этих файлов неверно (П).

## KeyEvents (v2)

```
u16 count
for each:
  u16 number
  u32 distance (0.1 нс времени пролёта)
  i16 slope × 1e-3 (дБ/км)
  i16 splice loss × 1e-3 (дБ)
  i32 reflection loss × 1e-3 (дБ)
  8 байт event type, например "1FFFFFLS"
  u32 end of previous
  u32 start of current
  u32 end of current
  u32 start of next
  u32 peak
  cstr comment
```

Источник: С (структура и типы полей); Ф (реальные значения, 8-байтовый тип
события, комментарии); П (формула перевода raw в расстояние).

Перевод времени в расстояние (как в pyOTDR/sor-reader):
`dist_km = raw * 1e-4 * c / n`, где `c = 0.299792458 км/мкс`.
Деления на 2 нет — прибор уже хранит одностороннее время (П; косвенно
проверено на файлах — `tests/sor.test.mjs` держит события внутри трассы и
фиксирует формулу без деления на 2). Точная проверка возможна только по
катушке известной длины; такого образца пока нет, поэтому статус —
**гипотеза**, подтверждённая косвенно. Для проверки заведите
`samples/lengths.csv` (файл; длина; допуск) — `tests/lengths.test.mjs`
сверит длину конца волокна и при расхождении назовёт причину (формула,
IOR/групповой показатель или паспорт катушки).

Тип события: `[0|1|2][A|M|...][4 hex]L[S|E]`.
`FFFF` в средней части — «порог не задан» (встречается `1FFFFFLS`) (Ф).
Расшифровка: 0 — потери, 1 — отражение, 2 — мульти; A — авто, M — ручное
(Ф+Г: `tests/events.test.mjs` — отрицательное отражение даёт `1FFFFFLS`).

Код `9999` и типы событий Exfo/Viavi/Yokogawa пока не проверены: образцов
этих приборов нет, их расшифровка — **гипотеза**. `9999` выводится как есть,
без догадок; неизвестная строка типа возвращается без изменений
(Г — `tests/events.test.mjs`).

## DataPts

```
u32 N
i16 number of traces (1)
u32 N (повтор)
u16 scaling factor
u16[N] raw
```

Источник: С (поля и порядок); Ф (`scaleRaw = 1000` в образцах, один набор
точек); Г (`tests/writer.test.mjs` — масштаб берётся из файла, а не из
константы).

Повтор `N` и смысл `i16 number of traces` — **гипотеза**: она проверена только
на файлах с одним набором. Второй `N` читается как длина массива, а не как
независимое число; файлы с несколькими наборами отклоняются
(Г — `tests/openstv.test.mjs`).

В коде `scaling factor` трактуется как число отсчётов на дБ
(1000 → 0.001 дБ на отсчёт), как в SR-4731. Это тоже **гипотеза**: единицы
масштаба в SR-4731 описаны неоднозначно, а образцы дают только `1000`.
Опорный уровень: `ref = noiseFloorLevel`, если прибор задал его (> 0),
иначе `max(raw)`; уровень `power = (ref - raw) / countsPerDb`
(Ф — в образцах `noiseFloorLevel = 65535`; Г — `tests/writer.test.mjs`
меняет это поле и проверяет сдвиг точек).
Ось X: `x_м = i * sampleSpacing * c / n` (в метрах).
