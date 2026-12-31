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
- **Etapa B**, conversación por voz, catálogo de modelos, medición con personas reales y cuaderno de Colab: construida y probada, **sin commit**. No descartar cambios ni crear un worktree desde HEAD: faltaría casi todo.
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

## Siguiente paso: reentrenar en Colab (web)
Decidido con el usuario: se hace en colab.research.google.com, no en local (esta PC no tiene gráfica NVIDIA y solo 7,4 GB de RAM).

Cuaderno: `training/colab/reentrenar_pronunciacion.ipynb`. Pasos: `training/README.md`. **El código de entrenamiento y exportación nunca se ha ejecutado**; la sección 10 es la prueba rápida.

1. El usuario revisa que las condiciones de EpaDB permitan una copia en su Drive privado y entrenar con ella.
2. Carpeta `reentrenamiento` en la raíz de Drive, con solo `train-00000-of-00001.parquet` (162 306 646 bytes, está en Descargas). **Nunca el de test.** Al menos 8 GB libres.
3. Subir el cuaderno a Colab, GPU T4, secciones 1 a 10. Si la 10 dice «Prueba rápida correcta», la 11 (larga). Si falla, el usuario pega el error y se corrige el cuaderno.
4. Si la sesión se corta: secciones 1 a 9 y luego la 11; continúa desde Drive.
5. Sección 12: descarga `modelo_pronunciacion.zip` e imprime su huella.
6. En la PC: `npm run finetuned -- install --zip <zip> --sha256 <huella>`, luego `-- fit`, luego `-- test`.

Reparto: apartados del entrenamiento para validar y ajustar, MBMPS y 8 hablantes de EpaDB (escritos en el cuaderno). Reservados para la prueba final, los 20 de EpaDB test más ERMS y NJS: no van a Colab y **se puntúan una sola vez**.

Se acepta solo si, en total y en cada corpus: al menos 90 % de correcciones ciertas, como mucho 5 % de falsas alarmas por sonido activado y al menos el doble de detección que hoy. Si no, la app sigue como está. Conectar un modelo aceptado a la app todavía no está hecho.

Riesgo conocido: el grupo para ajustar umbrales es pequeño; un buen modelo podría rechazarse por falta de casos.

## Pendiente después
- Probar la conversación con la voz y el micrófono del usuario (solo se probó con voces sintéticas). La espera medida fue de 3 a 5 s; la meta era menos de 3.
- Etapa C: gramática y vocabulario en el resumen, evolución por sonido, pares mínimos, botón «esto lo dije bien», historial exportable.
- Probar `setup.ps1`, `start.cmd` y modelos mayores en la otra PC (i5 7.ª gen, 16 GB, RX 460 de 2 GB).

## Dónde está cada cosa (fuera del proyecto)
- `C:\Users\joela\english-models`: modelos. `downloads\` guarda los originales.
- `C:\Users\joela\english-data\l2arctic` y `\epadb`: corpus, `manifest.jsonl` y cachés. Licencia CC BY-NC 4.0, uso no comercial.
- `C:\Users\joela\english-data\second-opinion`: experimento rechazado.
- `C:\Users\joela\english-data\herramientas`: guiones de prueba. `talk.mjs` simula una charla hablada; `stt.mts`, `conv.mts` y `convrep.py` miden la charla con transcripción real. Tienen rutas de una sesión anterior que hay que ajustar.
