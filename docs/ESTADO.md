# Estado del proyecto (30 de diciembre de 2026)

Punto de partida para cualquier sesión nueva. Los detalles de uso y las mediciones completas están en `README.md`; las explicaciones sencillas, en `docs/explicaciones/`.

## Qué es
Tutor de inglés por voz, personal y 100 % local, que conversa y corrige la pronunciación de hispanohablantes. Prioridad: que lo que corrige sea cierto (meta: 9 de cada 10), aunque se le escapen errores.

## Cómo trabajamos
- Opus planifica, decide, revisa y prueba. Un solo Sonnet construye. Haiku escribe las explicaciones en `docs/explicaciones/`, sin tocar código. Se responde en español.
- Se pide permiso antes de cada descarga (archivo, origen y tamaño), de cada commit y de cualquier subida.
- Nada de los corpus, modelos ni audios va a git.

## Qué está hecho
- **Etapa A**, pronunciación: en git (`2813f62`, `6ddc00d`).
- **Etapa B**, conversación por voz, catálogo de modelos, medición con personas reales y cuaderno de Colab: construida, probada y en git (`9769104`).
- Repositorio **público**: https://github.com/Franklin-Amador/tutor-ingles. No subir ahí modelos, corpus, audios ni datos personales.
- Últimas comprobaciones: 236 pruebas, typecheck y comprobador del cuaderno correctos.
- La app se arranca con `npm run build` y `npm run start` (configuración `tutor`, puerto 8787). El micrófono no funciona en el navegador integrado: usar Edge o Chrome.

## Qué corrige hoy
- Practicar: /z/ dicha como /s/, /θ/ de «think» y «-ed» omitida.
- Conversar: solo /z/ y /θ/, porque el reconocimiento de voz inventa terminaciones.
- Lo demás sale como «posible, sin confirmar».

| Medición con las reglas actuales, Practicar | Ciertas | Detecta |
|---|---|---|
| EpaDB, 30 hablantes de ajuste | 195/211 (92,4 %) | 3,6 % |
| EpaDB, 20 hablantes reservados | 132/147 (89,8 %) | 3,6 % |
| L2-ARCTIC, ajuste (EBVS, MBMPS) | 51/56 | 3,1 % |
| L2-ARCTIC, reservados (ERMS, NJS) | 33/34 | 2,2 % |

- En los 20 reservados marca por error 14 de 92 /z/ bien dichas (15 %).
- Conversación con transcripción real de Parakeet (L2-ARCTIC), solo /z/ y /θ/: 32/36. Cifra optimista: la regla se decidió viendo esos datos.

## Lo aprendido
- El modelo de fonemas «autocorrige» por el contexto de la frase («I sink that…» lo oye como «think»). La segunda pasada sobre la palabra recortada ayuda, pero no basta.
- Ningún umbral hace fiables ship/sheep ni v/b.
- La «segunda opinión» (modelo pequeño entrenado aquí) se rechazó: solo pasó /z/ y detectaba menos que las reglas. Código en `scripts/train/`.
- En EpaDB muchas personas leen las mismas frases: validar siempre también con frases apartadas.
- La copia de EpaDB escribe igual (`θʰ`) una /θ/ correcta y una /t/ aspirada: para /θ/ usar L2-ARCTIC.
- ONNX Runtime envía telemetría a Microsoft por defecto. Solo se carga desde `server/native.ts`, que la apaga; `npm run check:offline` lo comprueba.
- Dos procesos no deben compartir archivo de salida ni caché.

## Siguiente paso: exportar el modelo ya reentrenado
**El entrenamiento largo (sección 11) terminó en Colab: no hay que repetirlo.** Hizo 11 épocas y paró solo; la mejor es la 8.

- Está en el Drive del usuario, carpeta `reentrenamiento`: `best.pt` (el modelo) y `last.pt` (el avance). **No borrarlos ni cambiar la sección 1 del cuaderno.**
- Detecta el 34,1 % de los errores en los hablantes apartados, con un 5 % de falsas alarmas. No es comparable con el 3,6 % de la app (se mide de otra forma) y es optimista: esos hablantes eligieron la época. Falta anotar las cifras de «Modelo sin tocar» de la sección 8.
- Algo falló después y no se obtuvo el zip. **No se ha visto el error**: puede ser del cuaderno o un corte de Colab.

Pasos completos: `docs/SIGUIENTES-PASOS.md`. En resumen: secciones 1 a 9 y 12 del cuaderno (solo la 12 si Colab sigue conectado) y, en la PC, `install`, `fit`, revisar `fit` y `test` una sola vez.

Reparto: apartados del entrenamiento para validar y ajustar, MBMPS y 8 hablantes de EpaDB (escritos en el cuaderno). Reservados para la prueba final, los 20 de EpaDB test más ERMS y NJS: no van a Colab y **se puntúan una sola vez**.

Se acepta solo si, en total y en cada corpus: al menos 90 % de correcciones ciertas, como mucho 5 % de falsas alarmas por sonido activado y al menos el doble de detección que hoy. Si no, la app sigue como está. Conectar un modelo aceptado a la app todavía no está hecho.

Riesgo conocido: el grupo para ajustar umbrales es pequeño; un buen modelo podría rechazarse por falta de casos.

## Pendiente después
- Probar la conversación con la voz y el micrófono del usuario (solo se probó con voces sintéticas). La espera medida fue de 3 a 5 s; la meta era menos de 3.
- Etapa C: gramática y vocabulario en el resumen, evolución por sonido, pares mínimos, botón «esto lo dije bien», historial exportable.
- Probar `setup.ps1`, `start.cmd` y modelos mayores en la otra PC (i5 7.ª gen, 16 GB, RX 460 de 2 GB).

## Dónde está cada cosa (fuera del proyecto)
- `%USERPROFILE%\english-models`: modelos. `downloads\` guarda los originales.
- `%USERPROFILE%\english-data\l2arctic` y `\epadb`: corpus, `manifest.jsonl` y cachés. Licencia CC BY-NC 4.0, uso no comercial.
- `%USERPROFILE%\english-data\second-opinion`: experimento rechazado.
- `%USERPROFILE%\english-data\herramientas`: guiones de prueba. `talk.mjs` simula una charla hablada; `stt.mts`, `conv.mts` y `convrep.py` miden la charla con transcripción real. Tienen rutas de una sesión anterior que hay que ajustar.
