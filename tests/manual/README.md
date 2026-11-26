# Ручные проверки

Эти скрипты не входят в `node --test tests/*.test.mjs`: они печатают данные
для глазной проверки и запускаются вручную из корня репозитория.

```
node tests/manual/check.mjs tests/fixtures/small.sor
node tests/manual/test-identity.mjs tests/fixtures/small.sor
node tests/manual/test-writer.mjs tests/fixtures/small.sor
```

Автоматические тесты — в `tests/*.test.mjs`.
