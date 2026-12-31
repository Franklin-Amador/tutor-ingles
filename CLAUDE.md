# Tutor de inglés

Lee `docs/ESTADO.md` antes de empezar: estado, decisiones, mediciones y siguiente paso. Actualízalo cuando cambien.

- Responde en español. Opus planifica y revisa, un solo Sonnet construye, Haiku explica en `docs/explicaciones/`.
- Todo corre en local. Pide permiso antes de cada descarga (archivo, origen, tamaño), commit o subida.
- Hay mucho trabajo sin commit: no lo descartes ni trabajes desde un worktree de HEAD.
- Los corpus, modelos y audios no van a git.
- Hablantes reservados (EpaDB test, ERMS, NJS): no se usan para ajustar ni entrenar; el modelo reentrenado se puntúa con ellos una sola vez.
- `onnxruntime-node` y `sherpa-onnx-node` solo se cargan desde `server/native.ts`, que apaga la telemetría.
- Comprobar: `npm test`, `npm run typecheck`, `npm run build`, `npm run check:offline`.
