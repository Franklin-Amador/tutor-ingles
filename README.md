# Tutor de inglés hablado (etapas A y B)

Conversa en inglés con un tutor por voz y recibe correcciones de pronunciación sonido a sonido,
**100 % sin conexión**: el audio no sale de tu ordenador ni se guarda en disco. Internet solo se usa
para descargar los modelos, y solo cuando tú lo confirmas. El servidor escucha únicamente en
`127.0.0.1`.

**Telemetría, dicho claro:** `onnxruntime` (la biblioteca de Microsoft que ejecuta el modelo de
pronunciación) trae en Windows la telemetría **activada** y abre conexiones HTTPS a servidores de
Microsoft ([documento oficial](https://github.com/microsoft/onnxruntime/blob/main/docs/Privacy.md)).
Esta aplicación la desactiva (`ORT_DISABLE_TELEMETRY=1`) antes de cargar la biblioteca, también en sus
procesos hijos (`server/native.ts`). `npm run check:offline` lo comprueba: ejecuta una evaluación y un
turno de conversación reales y falla si algún proceso de la aplicación tiene una conexión fuera de
este PC. Ejecútalo después de actualizar dependencias.

## Instalar y ejecutar

Necesitas Windows 10/11 y Node 22.12 o superior.

```powershell
powershell -ExecutionPolicy Bypass -File .\setup.ps1   # comprueba Node, instala, compila y recomienda modelos
.\start.cmd                                            # arranca y abre el navegador; al cerrar la ventana se libera todo
```

A mano: `npm install`, `npm run build`, `npm start` (http://127.0.0.1:8787). Para desarrollar:
`npm run dev` y abre http://127.0.0.1:5173. Comprobaciones: `npm test` y `npm run typecheck`.

## Modelos

El catálogo (`models/catalog.json`) fija cada archivo por URL, tamaño, SHA-256 y licencia.

```powershell
npm run models                                        # qué hay, qué está instalado y qué conviene a tu PC
npm run models:download -- <id> [<id>...] --yes       # descarga (se puede reanudar) y verifica
npm run models:download -- <id> --from C:\carpeta      # instala archivos ya descargados, sin internet
```

También desde la pantalla **Modelos**: muestra tamaño, licencia y disco libre, pide confirmación y
permite cancelar. Se guardan en `%USERPROFILE%\english-models\<tipo>\<id>\` (el de
pronunciación, en `english-models\pronunciation\`). Otra carpeta: `ENGLISH_MODELS_DIR`.

Para conversar necesitas uno de cada: pronunciación (`wav2vec2-accent`), modelo de conversación,
llama.cpp (`llama-vulkan`), voz a texto, voz del tutor y `silero-vad`. Conjunto probado en 8 GB:

```
wav2vec2-accent llama-vulkan qwen3.5-2b parakeet-110m-en supertonic-3 silero-vad
```

`kokoro-en` necesita además `lexicon-en-us.txt` (6 MB, incluido en su descarga) porque sherpa-onnx 2.x
ya no usa el fonetizador espeak-ng, y en un Ryzen 5 5500U sintetiza varias veces más lento que el
tiempo real: usa Supertonic.

Medido en un Ryzen 5 5500U (CPU, voz sintética de Windows como entrada; no es tu voz):

| Modelo | tokens/s | Memoria de todo el proceso | Fin de tu frase → voz del tutor* |
|---|---|---|---|
| qwen3.5-0.8b | ~25 | ~2,2 GB | 2,4–3,0 s |
| qwen3.5-2b | ~13,5 | ~3,1 GB | 2,6–4,1 s |

\* sin contar el silencio de 0,8 s que marca el final del turno. El 2B conversa bastante mejor.

Al empezar una conversación se cargan todos los modelos (unos 13 s con el 2B). Se descargan de la
memoria un minuto después de cerrarla (10 minutos si solo has practicado). Si hay poca memoria libre,
«Conversar» lo avisa antes de empezar.

Latencia medida por la red local con el 2B + Parakeet + Supertonic y 3,5 GB libres, **contando** el
silencio de 0,8 s: entre 2,9 y 4,0 s desde que callas hasta que oyes al tutor (antes de optimizar,
5,2–6,3 s). El objetivo de 3 s no se cumple siempre. La consola muestra cada etapa en líneas
`[latencia]`. La tabla de arriba es anterior a esas optimizaciones.

Las recomendaciones son **estimaciones** (memoria total menos una reserva para Windows) hasta que
pulses «Probar en esta PC». `npm run bench [-- --llm id --stt id --tts id]` mide carga, memoria,
velocidad, reconocimiento, voz y el tiempo hasta que responde el tutor, e imprime seis turnos para
que los juzgues. Los informes quedan en `data\bench\`.

Sin modelos, la aplicación arranca y dice qué falta. Para probar la interfaz **con todo simulado**
(solo en desarrollo, con aviso amarillo): `$env:TUTOR_FAKE='1'; npm run dev`
(`PRON_FAKE_MODEL='1'` simula solo la pronunciación).

## Conversar

Pulsa «Empezar conversación» y habla. El turno termina tras un silencio (ajustable) o con «He
terminado»; también puedes escribir. Mientras el tutor habla se ignora el micrófono; «Interrumpir»
o la barra espaciadora lo cortan.

Con correcciones «al momento», si hay un error claro el tutor te lo explica y te pide repetir un
trozo de tu frase (dos intentos como máximo), y luego sigue la charla. Como mucho una corrección
por turno y nunca el mismo sonido dos turnos seguidos. «Al terminar el tema» y «Solo en el resumen»
no te interrumpen. «Terminar y ver resumen» lista las correcciones para escucharlas y repetirlas,
cada una como «Conseguido», «Sin confirmar» o «Por practicar».
Al repetir solo te felicita si el sonido salió bien; si no queda claro, lo dice y sigue. Si el resto de
tu frase parece mal entendido, no te pide repetirla: usa «I can say … again» con la palabra.
El modelo de lenguaje **nunca** juzga tu pronunciación: las correcciones son frases fijas basadas en
el análisis acústico.

### Límites de la corrección al conversar (léelos)

- El texto lo pone el reconocimiento de voz. Si dices mal «ship» y entiende «sheep», aquí **no se
  puede notar** (en «Practicar», con texto fijo, sí).
- Se ignoran las palabras donde casi todos los sonidos parecen mal. `conversation.extraLlr` (exigir
  más evidencia que al practicar) está en 0: en la medición quitaba correcciones ciertas y ninguna
  falsa. Con transcripciones reales tampoco ganaba (ver abajo).
- Al conversar solo se corrigen la /z/ y la /θ/. La terminación «-ed» queda como mucho en «posible,
  sin confirmar» (`conversation.unconfirmable`), porque el reconocimiento inventa o cambia
  terminaciones. Al repetir, con el texto conocido, se aplican las mismas reglas que al practicar.
- Medido con transcripciones reales de Parakeet sobre L2-ARCTIC, cuando aún había una regla para la
  «-s» final: 18 de 21 ciertas en calibración y 15 de 21 (71 %) en prueba. «-s»: 0 ciertas y 3 por
  mala transcripción («his» por «him», «becomes» por «became»). «-ed»: 1 cierta, 1 por mala
  transcripción («judged» por «judge») y 1 falsa. /θ/: 12 de 12. /z/: 20 de 24. Exigir 1,5 más de
  evidencia no mejoraba la calibración (15 de 18).
- Sin las terminaciones quedaban 17 de 19 en calibración y 15 de 17 en prueba. Se calculó **después
  de mirar ambos conjuntos**, así que no es una cifra limpia de prueba.
- Los modelos pequeños se equivocan, se repiten y a veces confunden su papel.

## Practicar

Elige una frase de práctica (o escribe la tuya), graba (o carga un WAV mono de 16 bits) y pulsa
«Evaluar». Máximo 30 segundos y 300 caracteres. Usa auriculares o un sitio silencioso.

La unidad de práctica es una **frase corta con una palabra foco** (subrayada); si hay un error en
ella, es la corrección principal. Los pares mínimos comparten frase («I saw a ship / sheep today»).

Con menos de 3 palabras o menos de 6 sonidos (`shortContext` en `config/scoring.json`) **nunca se
marca un error**, solo «posible, sin confirmar»: con palabras sueltas el modelo se equivoca demasiado.

## Segunda pasada: la palabra sola

El modelo de pronunciación escucha la frase entera y tiende a «corregir» por contexto: «I sink
that…» le suena a «think». Por eso cada palabra dudosa se vuelve a analizar **recortada**, sin frase
en la que apoyarse, y esa vista puede señalar un error que la frase completa ocultaba (sección `crop`
de `config/scoring.json`). Solo acusa si la frase completa ya se inclinaba algo hacia la confusión,
nunca señala sonidos omitidos y se salta las palabras funcionales. Añade de media 0,1 s por turno al
conversar (p90 0,4 s; máximo medido 0,6 s).

## Qué corrige de verdad (léelo)

El tutor solo marca como **error** tres cosas (al conversar, solo las dos primeras):

- la /z/ dicha como /s/ («zoo», «eyes»);
- la /θ/ de «think» dicha como otra consonante;
- la terminación «-ed» que falta.

Todo lo demás sale, como mucho, como «posible, sin confirmar», y no cuenta como error.
**Que no diga nada no significa que lo hayas pronunciado bien: la gran mayoría de los errores no se
detectan.**

### La medición

Umbrales ajustados con L2-ARCTIC (EBVS y MBMPS) y comprobados con ERMS y NJS (`calibration` en
`config/scoring.json`). Después se validaron con 50 hispanohablantes más, de EpaDB. Ambos corpus
tienen licencia CC BY-NC 4.0 y no se incluyen en el proyecto.

**La validación con EpaDB rechazó una de las cuatro reglas que había, la de la «-s» final** (15 de 22
ciertas en un grupo y 10 de 18 en el otro), y se ha quitado. Cifras con las cuatro reglas, tal como
salieron al validar:

| EpaDB, practicar, con la regla de «-s» | Ciertas | Detectado | /z/ correctas marcadas |
|---|---|---|---|
| 30 hablantes | 204 de 227 (90 %) | 3,8 % | 7 de 145 |
| 20 hablantes | 137 de 160 (**86 %, por debajo del objetivo del 90 %**) | 3,7 % | 16 de 92 (**17 %**) |

Cifras con las tres reglas actuales:

| Practicar | Correcciones ciertas | Detectado | /z/ correctas marcadas |
|---|---|---|---|
| EpaDB, 30 hablantes | 195 de 211 (92 %) | 3,6 % | 7 de 145 (5 %) |
| EpaDB, 20 hablantes | 132 de 147 (**89,8 %, por debajo del 90 %**) | 3,6 % | 14 de 92 (**15 %**) |
| L2-ARCTIC, calibración (2) | 51 de 56 (91 %) | 3,1 % | 4 de 77 (5 %) |
| L2-ARCTIC, prueba (2) | 33 de 34 (97 %) | 2,2 % | 1 de 80 (1 %) |
| Conversar con el texto correcto, calibración | 28 de 30 (93 %) | 1,7 % | 2 de 77 |
| Conversar con el texto correcto, prueba | 23 de 24 (96 %) | 1,5 % | 1 de 80 |

Cómo leerlas:

- **Si pronuncias bien la /z/, todavía puede marcarla mal**: en el grupo de 20 hablantes, una de cada
  seis o siete /z/ correctas. Las cifras de L2-ARCTIC eran demasiado optimistas.
- En esos corpus alrededor del 80 % de las /z/ estaban mal, lo que favorece la precisión.
- La quita de la «-s» se decidió mirando también los 20 hablantes, así que las cifras de tres reglas
  no son una prueba a ciegas.
- Las etiquetas de «th» de la copia de EpaDB no son fiables (una /θ/ correcta y una t aspirada se
  escriben igual); la /θ/ solo está medida con L2-ARCTIC. De «-ed» casi no hay datos.

## Límites

- Una pronunciación muy alejada del texto (por ejemplo, leer «como se escribe») puede rechazarse
  entera en lugar de corregirse.
- No detecta una -ed añadida («walked» donde el texto dice «walk») ni una «h» añadida.
- Una /t/ o /d/ final omitida antes de una consonante nunca se marca como error.
- Referencia: inglés americano (diccionario CMU). Otros acentos pueden marcarse de más.
- No evalúa acento de la palabra, ritmo ni entonación.
- Las palabras que no están en el diccionario salen como «no evaluada».
- No se comprueba la omisión de vocales.
- En palabras funcionales («at», «to», «of», «can»…) una vocal distinta nunca se marca como error:
  sus formas fuerte y débil son correctas.

## Comprobación con voces de Windows

```powershell
npm run check:voices                 # añade -- --verbose para ver cada par; --group d solo ese grupo
```

Genera audio sin conexión con las voces instaladas (se guarda en `%TEMP%\english-tutor-voices`,
fuera del proyecto) y pasa el análisis real. **Es una prueba de regresión, no una medida de
precisión**: son voces sintéticas. `--group`, `--verbose`, `--no-crop` y `--conversation` acotan o
detallan la salida. Desde que solo unos pocos sonidos pueden ser error, detecta muchos menos pares que
antes:

| Voces de Windows (practicar) | Antes | Ahora |
|---|---|---|
| (a) frases correctas: errores falsos | 0 en 84 | 0 en 84 |
| (b) pares mínimos cruzados: detectados | 50/68 | 8/68 |
| (c) Sabina leyendo inglés: errores marcados en 42 frases | 48 | 7 |
| (d) frases naturales, desarrollo: detectados / falsos | 18/32 / 0 | 5/32 / 0 |
| (d) frases naturales, reservada: detectados / falsos | 22/32 / 1 | 10/32 / 0 |

Al conversar: (b) 6/68, (c) 7, (d) 5/32 y 8/32, sin falsos (antes: (b) 31/68, (c) 20, (d) 13/32 y 17/32).

## Evaluar y calibrar

```powershell
npm run evaluate:l2arctic            # el evaluador tal como lo usa la app, sobre L2-ARCTIC
npm run import:epadb                 # parquet de KoelLabs/EpaDB -> wav + manifest.jsonl
npm run evaluate:epadb               # lo mismo sobre EpaDB
npm run import:l2arctic -- --root C:\datos\l2arctic --out C:\datos\l2arctic\manifest.jsonl --test SKA,MBMPS
npm run evaluate -- --data C:\datos\l2arctic --fit --out C:\datos\scoring-ajustado.json
```

El manifiesto es JSONL: `{"wav","text","speaker","split":"calibration"|"test","phones":[{"expected",
"label":"correct"|"substitution"|"deletion"|"insertion","actual"}]}` (ARPAbet; `expected: null` en
inserciones). Los umbrales se ajustan con los hablantes de calibración (objetivo: 90 % de precisión) y
se informan solo sobre los de prueba. Para usarlos, copia el archivo ajustado sobre
`config/scoring.json`. `evaluate:l2arctic` busca el corpus en `%USERPROFILE%\english-data\l2arctic\corpus`
y `evaluate:epadb` en `%USERPROFILE%\english-data\epadb` (o `--data`). Guardan las salidas del modelo junto a él, fuera del proyecto, e imprimen solo totales;
admiten `--mode practice|conversation`, `--split` y `--speaker`. La conversión de las etiquetas de
EpaDB y sus reservas están en `scripts/lib/epadb.ts`. Revisa la licencia de cualquier corpus antes de descargarlo.

## Licencias

Cada modelo muestra la suya en «Modelos» (Apache-2.0, MIT, CC-BY-4.0, OpenRAIL-M de Supertonic con
restricciones de uso, términos de Gemma). sherpa-onnx es Apache-2.0 y llama.cpp MIT.

## Licencias de datos

Diccionario CMUdict (dominio público) mediante `cmu-pronouncing-dictionary` (ISC).
