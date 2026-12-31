# Cómo funciona la conversación y qué tan exacta es (etapa B)

## 1. Cómo funciona una conversación

Cuando hablas, pasan varias cosas, todas dentro de tu ordenador:

1. **Detección de silencio (Silero).** Decide cuándo empiezas a hablar y cuándo terminas.
2. **Voz a texto (Parakeet).** Convierte lo que dijiste en texto.
3. **Evaluador de pronunciación (wav2vec2).** Mira el audio sonido a sonido y decide si algún sonido está mal dicho.
4. **Modelo de conversación (Qwen 2B).** Lee el texto y responde en inglés.
5. **Voz del tutor (Supertonic).** Convierte la respuesta en audio.

Todo funciona sin internet, y el audio no se guarda.

Importante: el modelo de conversación **nunca juzga tu pronunciación**. No puede oír. Las correcciones de pronunciación vienen solo del evaluador, y el tutor las dice con frases fijas.

## 2. El ciclo de corrección

Cuando hay un error claro, el tutor:

1. Lo detecta.
2. Te explica la corrección y te pide que repitas un trozo de tu frase.
3. Comprueba si lo dijiste mejor.
4. Si no queda claro, lo dice. No finge que estaba bien.

Hace como máximo dos intentos, y como mucho una corrección por turno. Si no hay un error claro, sigue la charla sin corregir.

## 3. Privacidad

La biblioteca de Microsoft que ejecuta el modelo de pronunciación (ONNX Runtime) trae en Windows la telemetría activada. Eso significa que envía datos de uso a servidores de Microsoft. La primera versión que probaste también la tenía.

Ahora está desactivada. La aplicación la apaga antes de cargar la biblioteca, también en sus procesos hijos. Además, la comprobación `npm run check:offline` ejecuta una evaluación y una conversación reales, y falla si algún proceso de la aplicación se conecta fuera de tu PC. Conviene ejecutarla después de actualizar las dependencias.

No sabemos exactamente qué contenían esos datos. Nada indica que incluyeran tu voz.

## 4. Qué se ha medido con personas reales

Se usaron grabaciones de personas que aprenden inglés: L2-ARCTIC (4 hablantes) y EpaDB (50 hablantes). Las reglas se ajustaron con unos hablantes y se validaron con otros.

Hoy el tutor corrige estas cosas:

- **En la práctica:** la /z/ dicha como /s/ («zoo»), la /θ/ de «think» dicha como otra consonante, y la terminación «-ed» que falta.
- **En la conversación:** solo la /z/ y la /θ/. La «-ed» no se corrige, porque el reconocimiento de voz a veces inventa o cambia las terminaciones.

Con EpaDB y las tres reglas actuales, en la práctica:

- **30 hablantes:** 195 de 211 correcciones eran ciertas (92 %).
- **20 hablantes:** 132 de 147 eran ciertas (90 %; exactamente 89,8 %, justo por debajo del objetivo de 9 de cada 10).

Pero hay un límite grande: el tutor detecta solo unos 4 de cada 100 errores que marcaron los expertos. La gran mayoría de los errores no se señalan.

Además, en el grupo de 20 hablantes, 14 de 92 /z/ bien dichas fueron corregidas por error. Es decir, alrededor de una de cada siete.

## 5. Qué significa esto para ti

- **Que el tutor no diga nada no significa que lo hayas dicho bien.** Solo significa que no encontró un error claro.
- **Si te corrige la /z/ y crees que la dijiste bien, duda de la corrección.** Puede estar equivocada.
- **Los pares «ship» / «sheep» y «v» / «b» todavía no son fiables.** Al conversar, si dices «ship» y se entiende «sheep», el tutor no puede notarlo. En la práctica, con texto fijo, como mucho lo marca como «posible, sin confirmar», nunca como error.

## 6. El experimento de la «segunda opinión»

Se probó un modelo pequeño, entrenado en este PC, para intentar detectar más errores. No detectó más que las reglas actuales, así que no se añadió.

La razón es sencilla: el modelo pequeño solo puede usar lo que el modelo que escucha ya oye. Si el que escucha no percibe el error, el modelo pequeño tampoco puede verlo.
