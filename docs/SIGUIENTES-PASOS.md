# Siguientes pasos: del modelo reentrenado a la prueba final

Escrito el 30 de diciembre de 2026. Es más reciente que `docs/ESTADO.md` y `training/README.md`: donde no coincidan sobre Colab, vale este archivo.

## Dónde nos quedamos

**El entrenamiento largo (sección 11 del cuaderno) ya terminó. No hay que repetirlo.**

- Hizo 11 épocas y paró solo. La mejor fue la 8.
- El modelo está en Drive, carpeta `reentrenamiento`, archivo `best.pt`. El avance está en `last.pt`.
- En los hablantes apartados detecta el 34,1 % de los errores, con un 5 % de falsas alarmas. No se puede comparar con el 3,6 % de la app, que se mide de otra forma. Además es una cifra optimista, porque esos mismos hablantes sirvieron para elegir la época.
- Algo falló después y no se obtuvo el zip. **Todavía no se ha visto el error**, así que no se sabe si es del cuaderno o un corte de Colab.

**No borres nada de la carpeta `reentrenamiento` ni cambies la sección 1 del cuaderno** hasta terminar la prueba final.

## Parte 1: en Colab

1. Mira en la carpeta `reentrenamiento` de Drive si hay un `modelo_pronunciacion.zip`. Si está, el modelo llegó a exportarse: descárgalo y pasa a la parte 2. Si no tienes la huella que imprimió la sección 12, lee la nota del final.
2. Abre `training/colab/reentrenar_pronunciacion.ipynb` en [Colab](https://colab.research.google.com) y elige GPU T4.
3. Ejecuta las secciones 1 a 9, en orden. Se repite una descarga de unos 6,5 GB, pero en Colab, no en la PC.
4. **Sáltate la 10 y la 11** y ejecuta la 12. Si Colab seguía conectado desde el entrenamiento, basta con la 12. Puede parecer parada, porque mide el modelo sin usar la gráfica.
5. Copia las líneas «Modelo sin tocar» (sección 8), «Modelo exportado (int8)» y «Huella del zip» (sección 12).
6. Guarda `modelo_pronunciacion.zip` sin descomprimir.

Si la sección 12 falla, no sigas: copia el error completo. Con él se corrige el cuaderno y se comprueba con `python training/colab/verify_local.py`.

## Parte 2: en la PC

Desde la carpeta del proyecto, de uno en uno:

```powershell
npm run finetuned -- install --zip <ruta al zip> --sha256 <huella>
```

Comprueba el zip y lo instala aparte. No toca el modelo actual.

```powershell
npm run finetuned -- fit
```

Ajusta los umbrales con los hablantes apartados y los congela. **Para aquí y revisa que el resultado tenga sentido.**

```powershell
npm run finetuned -- test
```

Es el examen final con los hablantes reservados (EpaDB test, ERMS y NJS). **Se hace una sola vez.**

## Parte 3: decidir

Se acepta solo si, en total y en cada corpus, cumple las tres condiciones:

- al menos 90 % de correcciones ciertas;
- como mucho 5 % de falsas alarmas en cada sonido activado;
- al menos el doble de errores detectados que hoy.

Las condiciones no se cambian después de ver el resultado.

- **Si se acepta:** queda por construir la conexión del modelo nuevo con la app.
- **Si se rechaza:** la app sigue como está, y se anotan los números y el motivo en `docs/ESTADO.md`.

## Nota sobre la huella

Si el zip está en Drive pero no tienes la huella que imprimió Colab, puedes calcularla en la PC:

```powershell
Get-FileHash <ruta al zip>
```

Sirve para poder instalarlo, pero no demuestra que la descarga llegara entera. Es mejor la que imprime la sección 12.

## Al pasar a otra PC

El repositorio no incluye los modelos, los corpus, los audios ni `best.pt`. `setup.ps1` prepara la app, y los modelos se descargan después desde «Modelos» en la aplicación o con `npm run models:download`. Los corpus hay que copiarlos o descargarlos aparte.
