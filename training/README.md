# Reentrenar el modelo de pronunciación

Ajusta el modelo de fonemas con lo que los expertos **oyeron** en hablantes de español. La app no cambia hasta que un modelo nuevo pase la prueba, y ni siquiera entonces se cambia solo.

**Licencias:** EpaDB y L2-ARCTIC son CC BY-NC 4.0: uso personal y no comercial. No publiques el modelo ni subas datos a git.

## Dónde nos quedamos

El primer modelo reentrenado se probó el 31 de diciembre de 2026 y **se rechazó**: solo el 82 % de sus correcciones eran ciertas. La app sigue con el modelo de siempre. Resultado en `docs/ESTADO.md`.

## 1. En Google Colab, desde cero (con tu cuenta)

1. Comprueba que las condiciones de EpaDB que aceptaste permiten entrenar con una copia en tu Drive.
2. Crea la carpeta `reentrenamiento` en la raíz de tu Drive y sube **solo** `train-00000-of-00001.parquet` (no el de test).
3. Abre `colab/reentrenar_pronunciacion.ipynb` en Colab, elige GPU T4, pon `EXPORT_ONLY = False` en la sección 1 y sigue las celdas. Haz la prueba rápida antes del entrenamiento largo.
4. Descarga `modelo_pronunciacion.zip` sin descomprimirlo y apunta la huella que imprime.

## 2. En tu PC

```
npm run finetuned -- install --zip <ruta al zip> --sha256 <huella>
npm run finetuned -- fit
npm run finetuned -- test
```

- `install` comprueba huellas y vocabulario e instala en `english-models\pronunciation-ft`. Nunca toca el modelo actual.
- `fit` ajusta los umbrales solo con los hablantes apartados del entrenamiento y los congela en `frozen.json`.
- `test` puntúa **una sola vez** a los hablantes reservados (EpaDB test, ERMS y NJS), con el modelo de hoy y el nuevo. Se acepta si, en total y en cada corpus: al menos 90 % de correcciones ciertas, como mucho 5 % de falsas alarmas en cada sonido activado y al menos el doble de errores detectados que hoy.

Si se rechaza, no hay que hacer nada: la app sigue con el modelo de hoy. Si se acepta, el cambio en la app es un paso aparte que todavía no está hecho.

## Comprobar el cuaderno sin GPU

```
python training/colab/verify_local.py
```

Usa Python y numpy con los corpus locales (solo calibración) y compara las etiquetas con las de `scripts/lib`. No prueba nada que necesite torch.
