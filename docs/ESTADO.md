# Estado del proyecto (31 de diciembre de 2026)

Punto de partida para cualquier sesión nueva. La guía de uso paso a paso y las mediciones completas están en `README.md`; las explicaciones sencillas, en `docs/explicaciones/`.

## Qué es
Tutor de inglés por voz, personal y 100 % local, que conversa y corrige la pronunciación de hispanohablantes. Prioridad: que lo que corrige sea cierto (meta: 9 de cada 10), aunque se le escapen errores.

## Cómo trabajamos
- Opus planifica, decide, revisa y prueba. Un solo Sonnet construye. Haiku escribe las explicaciones en `docs/explicaciones/`, sin tocar código. Se responde en español.
- Se pide permiso antes de cada descarga (archivo, origen y tamaño), de cada commit y de cualquier subida.
- Nada de los corpus, modelos ni audios va a git.

## Qué está hecho
- **Etapa A**, pronunciación: en git (`2813f62`, `6ddc00d`).
- **Etapa B**, conversación por voz, catálogo de modelos, medición con personas reales y cuaderno de Colab: construida, probada y en git (`9769104`).
- **Escucha** y nuevo aspecto de toda la interfaz (31-12-2026): construidos, probados y en git. La voz lee una frase, la persona la escribe y se compara palabra por palabra. Código en `web/src/Listening.tsx`, `dictation.ts` (comparación) y `phrases.ts` (60 frases propias); `POST /api/tts` acepta `slow`. Practicar y Conversar funcionan igual que antes.
- Repositorio **público**: https://github.com/Franklin-Amador/tutor-ingles. No subir ahí modelos, corpus, audios ni datos personales.
- Últimas comprobaciones: 271 pruebas, typecheck, build y `check:offline` correctos. Escucha se probó en el navegador integrado con la voz real, a 1000 y 320 px, en claro y en oscuro.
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

## Reentrenamiento en Colab: RECHAZADO (31-12-2026)
**La app sigue con el modelo de siempre.** Prueba única con los hablantes reservados, umbrales congelados de antemano (sin contar /θ/ en EpaDB, cuyas etiquetas no son fiables):

| Reservados | Hoy: ciertas | Reentrenado: ciertas | Errores detectados |
|---|---|---|---|
| Total | 148/163 (91 %) | 268/327 (82 %) | 1,8 veces |
| EpaDB (20 personas) | 115/129 (89 %) | 238/285 (84 %) | 2,1 veces |
| L2-ARCTIC (ERMS, NJS) | 33/34 (97 %) | 30/42 (71 %) | 0,9 veces |

- Incumple el 90 % de ciertas en total y en los dos corpus, y el doble de detección en total y en L2-ARCTIC. Falsas alarmas en /z/ bien dichas: 23/90 en EpaDB (límite 5 %).
- Detecta más porque corrige más, pero se equivoca más: justo lo contrario de la prioridad del proyecto.
- Los umbrales se ajustaron en la práctica con 8 personas (una sola de L2-ARCTIC; `spkr31` se rechaza entera por volumen bajo) y casi sin /z/ bien dichas en EpaDB (3), así que el ajuste no podía ver esas falsas alarmas.
- **No reajustar este modelo mirando a los reservados.** Un modelo futuro necesita más personas apartadas y más /z/ correctas para ajustar, y atacar ship/sheep y v/b de otra forma. Resultado completo en `pronunciation-ft\result.json`.

### Cómo se llegó hasta aquí
Modelo instalado aparte en `%USERPROFILE%\english-models\pronunciation-ft`. Zip: SHA-256 `facd944128cd6ddf3656d5d96bb416fc1620412f545eed6e28f3a6586a2c0213`, época 8.

| Métrica del cuaderno, 5 % de falsas alarmas | Sin tocar | Reentrenado (int8) |
|---|---|---|
| Hablantes apartados | 18,6 % | 33,6 % |
| Frases apartadas | 19,5 % | 30,6 % |

**Ajuste corregido.** El primer `fit` ignoraba las protecciones del evaluador (`blocked` en `decision.ts`) y descartaba reglas buenas. Ahora las tiene en cuenta; ni las protecciones ni los criterios han cambiado. `frozen.json` abre `z-s`, `s-ending-deletion`, `final-deletion`, `final-stop-deletion` y `deletion`. El anterior quedó en `frozen-v1-descartado.json`.

| Hablantes apartados (cifra optimista: se ajustó con ellos) | Hoy | Primer ajuste | Ajuste corregido |
|---|---|---|---|
| Total | 59/60 ciertas | 113/117 | 146/152 |
| EpaDB | 52/53 | 97/100 | 123/127 |
| L2-ARCTIC | 7/7 | 16/17 | 23/25 |

Comprobaciones más duras:
- **Por turnos** (ajustar sin una persona y medir en ella): 139/158 ciertas (88 %); EpaDB 118/131, L2-ARCTIC 21/27.
- **Frases apartadas**: EpaDB 21/24 (hoy 18/19), L2-ARCTIC 11/15 (hoy 11/13). Falsas alarmas de /z/ en EpaDB: 0/19.
- **79 grabaciones de volumen muy bajo, amplificadas** (`spkr31` entera y 15 de `spkr29`; no entraron en el ajuste porque la app las rechaza): 11/12 ciertas, frente a 8/10 hoy.
- Exigir 95 % al ajustar sube la cifra por turnos a 99/107, pero deja la detección en 1,7 veces la de hoy: no llegaría al doble. Reunir la segunda escucha de todas las palabras no cambia nada.

Ya antes de la prueba el pronóstico era de rechazo. Ship/sheep (como mucho 43/59, 73 %) y v/b siguen sin resolverse.

Para más adelante: la app rechaza grabaciones de volumen muy bajo que el modelo sí puede evaluar si se amplifican.

Colab: el cuaderno antiguo agotó la RAM y luego falló con «El ONNX no coincide con PyTorch», una falsa alarma de causa desconocida (en un proceso aparte difiere 0,0003 como mucho). El cuaderno corregido exporta en procesos aparte; entero no se ha ejecutado en Colab, solo una celda equivalente.

Reparto: apartados del entrenamiento para validar y ajustar, MBMPS y 8 hablantes de EpaDB (escritos en el cuaderno). Reservados para la prueba final, los 20 de EpaDB test más ERMS y NJS: no van a Colab y **se puntúan una sola vez**.

Se acepta solo si, en total y en cada corpus: al menos 90 % de correcciones ciertas, como mucho 5 % de falsas alarmas por sonido activado y al menos el doble de detección que hoy. Si no, la app sigue como está. Conectar un modelo aceptado a la app todavía no está hecho.

## Aspecto de la interfaz
Todo en `web/src/styles.css`, con colores en variables para claro y oscuro. El inglés que se estudia va en letra con remates y la interfaz en español, sin ellos. Sin fuentes ni iconos externos: los iconos son SVG en `Icon.tsx`.

## Pendiente después
- Siguiente paso recomendado: probar la conversación con la voz y el micrófono del usuario (solo se probó con voces sintéticas). La espera medida fue de 3 a 5 s; la meta era menos de 3.
- Etapa C: gramática y vocabulario en el resumen, evolución por sonido, pares mínimos, botón «esto lo dije bien», historial exportable.
- Probar `setup.ps1`, `start.cmd` y modelos mayores en la otra PC (i5 7.ª gen, 16 GB, RX 460 de 2 GB).

## Dónde está cada cosa (fuera del proyecto)
- `%USERPROFILE%\english-models`: modelos. `downloads\` guarda los originales.
- `%USERPROFILE%\english-data\l2arctic` y `\epadb`: corpus, `manifest.jsonl` y cachés. Licencia CC BY-NC 4.0, uso no comercial.
- `%USERPROFILE%\english-data\second-opinion`: experimento rechazado.
- `%USERPROFILE%\english-data\herramientas`: guiones de prueba. `talk.mjs` simula una charla hablada; `stt.mts`, `conv.mts` y `convrep.py` miden la charla con transcripción real. Tienen rutas de una sesión anterior que hay que ajustar.
