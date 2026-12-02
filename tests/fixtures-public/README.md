# Публичные образцы SOR v1

Эти файлы **не входят** в репозиторий: они распространяются под GPL-3.0, а
OpenSTV — под MIT. Чтобы прогнать проверку чтения Bellcore 1.0, скачайте их
локально:

- https://github.com/sid5432/pyOTDR/blob/master/data/demo_ab.sor
- https://github.com/sid5432/pyOTDR/blob/master/data/M200_Sample_005_S13.sor

Положите файлы в этот каталог под теми же именами. `tests/public-v1.test.mjs`
подхватит их, а без файлов просто пропустит проверки (skip), не ломая сборку.
Каталог `*.sor` исключён из git, поэтому случайно закоммитить образцы нельзя.

Источник: https://github.com/sid5432/pyOTDR (Copyright (c) Sidney Li and
contributors, GPL-3.0). Файлы используются только как эталон чтения v1.
