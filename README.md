# Tutor de pronunciación en inglés (etapa A)

Evalúa tu pronunciación del inglés sonido a sonido, **100 % sin conexión**: el audio no sale de tu
ordenador ni se guarda en disco. Esta etapa solo evalúa la pronunciación; todavía no hay conversación.

## Instalar y ejecutar

Necesitas Node 22.12 o superior.

```powershell
npm install
npm run build
npm start          # http://127.0.0.1:8787
```

Para desarrollar: `npm run dev` y abre http://127.0.0.1:5173.
Comprobaciones: `npm test` y `npm run typecheck`.

## Modelo

`mehuljain97/accent-improver-wav2vec2-onnx` (Hugging Face, licencia Apache-2.0, unos 360 MB),
fijado a la revisión `e579117b8b8b553cccc0676cc098a959a780548c`.

```powershell
npm run models:download              # solo muestra qué se descargaría
npm run models:download -- --yes     # descarga (se puede reanudar) y verifica SHA-256
```

Se guarda en `%USERPROFILE%\english-models\pronunciation\`, fuera de OneDrive. Para usar otra
carpeta, define `ENGLISH_MODELS_DIR`. Los dos archivos se verifican por SHA-256.

Sin modelo, la aplicación arranca y lo indica. Para probar la interfaz con **resultados simulados**
(solo en desarrollo; aparece un aviso amarillo): `$env:PRON_FAKE_MODEL='1'; npm run dev`.

## Uso

Elige una frase de práctica (o escribe la tuya), graba (o carga un WAV mono de 16 bits) y pulsa
«Evaluar». Máximo 30 segundos y 300 caracteres. Usa auriculares o un sitio silencioso.

La unidad de práctica es una **frase corta con una palabra foco** (subrayada); si hay un error en
ella, es la corrección principal. Los pares mínimos comparten frase («I saw a ship / sheep today»).

Con menos de 3 palabras o menos de 6 sonidos (`shortContext` en `config/scoring.json`) **nunca se
marca un error**, solo «no estoy seguro»: con palabras sueltas el modelo se equivoca demasiado.

## Límites (léelos)

- **Los umbrales no están calibrados** (`config/scoring.json`, `calibrated: false`). Habrá falsas
  alarmas y errores no detectados. Toma las correcciones como orientación.
- No se ha medido con voces reales (ver «Comprobación con voces de Windows»).
- Una pronunciación muy alejada del texto (por ejemplo, leer «como se escribe») puede rechazarse
  entera en lugar de corregirse.
- No detecta una -ed añadida («walked» donde el texto dice «walk») ni una «h» añadida.
- Una /t/ o /d/ final omitida antes de una consonante nunca se marca como error.
- Referencia: inglés americano (diccionario CMU). Otros acentos pueden marcarse de más.
- No evalúa acento de la palabra, ritmo ni entonación.
- Las palabras que no están en el diccionario salen como «no evaluada».
- No se comprueba la omisión de vocales.

## Comprobación con voces de Windows

```powershell
npm run check:voices                 # añade -- --verbose para ver cada par
```

Genera audio sin conexión con las voces instaladas (se guarda en `%TEMP%\english-tutor-voices`,
fuera del proyecto) y pasa el análisis real. **Es una prueba de regresión, no una medida de
precisión**: son voces sintéticas. Con David, Zira (en-US) y Sabina (es-MX), umbrales actuales:

- (a) frases correctas, voces nativas: 0 errores falsos en 84 frases (35 «dudosos» en 1122 sonidos);
- (b) pares mínimos cruzados: 46/68 detectados, 19 dudosos, 3 no detectados;
- (c) Sabina leyendo inglés: 38 errores marcados en 42 frases, incluidas 7 rechazadas enteras.

## Evaluar y calibrar

```powershell
npm run import:l2arctic -- --root C:\datos\l2arctic --out C:\datos\l2arctic\manifest.jsonl --test SKA,MBMPS
npm run evaluate -- --data C:\datos\l2arctic --fit --out C:\datos\scoring-ajustado.json
```

El manifiesto es JSONL: `{"wav","text","speaker","split":"calibration"|"test","phones":[{"expected",
"label":"correct"|"substitution"|"deletion"|"insertion","actual"}]}` (ARPAbet; `expected: null` en
inserciones). Los umbrales se ajustan con los hablantes de calibración (objetivo: 90 % de precisión) y
se informan solo sobre los de prueba. Para usarlos, copia el archivo ajustado sobre
`config/scoring.json`. Revisa la licencia de cualquier corpus antes de descargarlo.

## Licencias de datos

Diccionario CMUdict (dominio público) mediante `cmu-pronouncing-dictionary` (ISC).
