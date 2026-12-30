# Cómo funciona la pronunciación (etapa A)

## 1. Qué hace hoy y qué no

La app escucha una frase que lees en voz alta (o un archivo WAV) y te dice, sonido a sonido,
cuáles suenan bien, cuáles dudosos y cuáles con error. Si detecta un error típico de quien
habla español, te explica cómo corregirlo. Todo corre en tu ordenador, sin internet, y el audio
no se guarda. **Todavía no conversa**: por ahora solo evalúa la pronunciación. Además, los
umbrales aún no están calibrados con personas reales, así que las correcciones son orientativas.

## 2. El recorrido de una grabación

Ejemplo: dices «think» como «tink».

1. **Texto a sonidos.** La app busca «think» en un diccionario (CMUdict) y obtiene sus
   **fonemas**: la unidad mínima de sonido. «Think» tiene cuatro: /θ/, /ɪ/, /ŋ/, /k/. Aunque
   tenga cinco letras.
2. **Revisión del audio.** Comprueba que no sea demasiado corto, mudo, saturado o con mucho ruido.
3. **Modelo acústico.** Una red neuronal (wav2vec2, en formato ONNX) mira el audio en tramos de
   20 milisegundos y dice qué sonido es más probable en cada tramo.
4. **Alineación.** La app no sabe de antemano dónde empieza y acaba cada sonido. La **alineación**
   reparte los fonemas esperados a lo largo del tiempo: por ejemplo, la /θ/ ocupa los primeros
   tramos de la grabación.
5. **Comparación con alternativas.** Para cada sonido, compara lo esperado con las confusiones
   típicas del español (en `rules/spanish-l1.ts`). Para la /θ/ son /t/, /s/ y /f/. Calcula dos
   números:
   - **LLR** (razón de verosimilitud): cuánto más probable es la confusión que el sonido correcto.
     Está en escala logarítmica; un 4 significa unas 55 veces más probable.
   - **GOP**: qué tan claro está el sonido esperado frente al competidor más fuerte.
6. **Umbrales.** Un **umbral** es el valor a partir del cual algo cuenta como señal. Están en
   `config/scoring.json`. Para confundir /θ/ con /t/ hacen falta LLR ≥ 4 y GOP ≤ −1,6.
7. **Veredicto.** En «tink» la /θ/ supera las dos señales, así que sale como **error**. Si hay
   indicios pero no llegan a esos umbrales, es **dudoso** (tiene sus propios límites, más bajos).
   Si no hay indicios, es **ok**.
8. **Mensaje.** Se muestra la corrección principal con un consejo y ejemplos (think / sink). Se
   prioriza la palabra subrayada y el error que más dificulta entenderte.

## 3. Por qué no se usa un reconocedor de voz normal

Un reconocedor corriente busca la frase más probable y tiende a «arreglar» lo que oye: si dices
«tink», te entiende «think» y no te dice nada. Aquí hace falta lo contrario: medir lo que
realmente has dicho. Por eso, antes de puntuar, la app compara lo que oye con el texto; si se
aleja demasiado (más del 60 % de los sonidos no coinciden, con al menos 3 fallos), rechaza la
grabación y te pide que leas la frase mostrada.

## 4. Qué significan «bien», «no estoy seguro» y «corregir»

- **ok**: la señal es clara y coincide con lo esperado.
- **dudoso** («no estoy seguro»): hay indicios de un fallo, pero no bastan. No corrige.
- **error** (corrección): las dos señales superan el umbral.

Prefiere callar antes que corregir mal, porque una corrección falsa te enseña un error que no
cometiste. Por eso los umbrales están puestos para ser prudentes. Y en frases muy cortas, un
posible error se rebaja a «dudoso».

## 5. Por qué se practica con frases y no con palabras sueltas

Con una sola palabra, el modelo tiene muy poco contexto y se equivoca más. En la prueba que se
describe, 6 de las 7 correcciones falsas a voces nativas ocurrieron con palabras sueltas. Por
eso la app no marca errores si hay menos de 3 palabras o menos de 6 sonidos: solo «no estoy seguro».

## 6. Resultados con voces sintéticas de Windows

Se probó con voces de Windows (David, Zira y Sabina). Son una **prueba de regresión**, no una
medida de precisión con personas:

- 84 frases correctas de voces nativas: **0 correcciones falsas** (35 dudosos en 1122 sonidos).
- 68 pares mínimos (como «ship» / «sheep»): **46 detectados**, 19 dudosos y 3 no detectados.

Las voces sintéticas no hablan como una persona real, así que estos números no dicen cuán exacta
es la app con tu voz. Además, «ship» a veces queda como «no estoy seguro» en lugar de como error.
Eso es prudencia, no un acierto garantizado.

## 7. Qué falta

- **Calibrar con personas reales.** La idea es usar el corpus L2-ARCTIC (grabaciones de personas
  que aprenden inglés, con sonidos anotados). Los umbrales se ajustan con unos hablantes y se
  miden con otros, con el objetivo de un 90 % de precisión. Hay que revisar la licencia del corpus
  antes de descargarlo.
- **La conversación.** Todavía no existe; es la siguiente etapa.

## 8. Mapa de carpetas

- `server/`: el servidor web y la lógica de pronunciación.
  - `server/pronunciation/assess.ts`: orquesta todo el proceso.
  - `audio/`: revisión y normalización del audio.
  - `acoustic/`: modelo de voz (real o simulado).
  - `g2p/`: pasa el texto a sonidos con el diccionario.
  - `scoring/`: alineación, candidatos y puntuación.
  - `decision.ts`: decide ok, dudoso o error.
  - `rules/`: confusiones típicas del español.
- `web/`: la interfaz (pantallas de práctica y resultados).
- `shared/`: tipos comunes y lectura de WAV.
- `config/`: los umbrales (`scoring.json`).
- `scripts/`: descargar el modelo, comprobar voces, importar L2-ARCTIC y evaluar.
- `tests/`: comprobaciones automáticas.
- `docs/`: explicaciones como esta.
