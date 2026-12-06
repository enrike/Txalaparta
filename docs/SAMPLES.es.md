# Grabar los sonidos de tu txalaparta

*(English version: [SAMPLES.md](SAMPLES.md) · Euskarazko bertsioa: [SAMPLES.eu.md](SAMPLES.eu.md))*

La máquina toca golpes grabados de una txalaparta de verdad. La app trae un juego de sonidos
(`0salazar4`), pero suena mucho mejor con tu propia txalaparta.

Lo más fácil es **TABLAS → Grabar mi txalaparta…** en la app: golpea cada tabla unas diez
veces, de suave a fuerte, y la app corta los golpes, los usa y aprende a reconocer tus tablas.
**Descargar (.zip)** guarda ese juego como una carpeta que puedes volver a cargar o editar.

Esta guía sirve para preparar un juego a mano (por ejemplo con varias zonas por tabla, o a
partir de grabaciones mejores) y cargarlo con **TABLAS → Cargar carpeta…**.

## Qué es un juego de sonidos

Una carpeta con un archivo por golpe, llamado `plankPZL.wav`:

| Cifra | Qué es | Valores |
|---|---|---|
| **P** | tabla | 0–9, en el orden que quieras (p. ej. 0 = la más grave o la más cercana), pero siempre el mismo |
| **Z** | zona (en qué parte de la tabla cae el golpe) | 0–4, del extremo de la tabla hacia el centro |
| **L** | nivel, del golpe más suave al más fuerte | 0–9 |

Ejemplos: `plank000.wav` es la tabla 0, zona 0, golpe más suave; `plank213.wav` es la
tabla 2, zona 1, cuarto nivel.

- No hacen falta todas las zonas ni todos los niveles. Basta una zona por tabla; 3 a 5
  niveles por zona suenan bien. Pueden faltar números: si una zona tiene los niveles 0, 1 y
  3, se usan como suave, medio y fuerte.
- Con 1 zona, todos los golpes la usan; con 2 zonas se usan las dos por igual; con 3 zonas la
  del medio (Z = 1) es la que más se usa (65 %); con 4 o 5 zonas, las del medio son las que
  más se usan.
- Si la máquina quiere una tabla que no tiene sonidos, usa la tabla más cercana que tenga.
- También valen otros formatos (`.mp3`, `.ogg`, `.flac`, `.opus`, `.m4a`, `.aac`). Si el mismo
  golpe está en dos formatos, se usa el WAV.
- Los juegos hechos con la versión de SuperCollider (su "grabador de tablas") usan los mismos
  nombres y se cargan tal cual.
- Un `planks.json` en la carpeta (lo escribe *Descargar (.zip)*) guarda los ejemplos para
  reconocer las tablas. Sin él, se usan los propios sonidos como ejemplos.

## Cómo usa la app los archivos

En cada golpe la máquina elige una zona (con los pesos de arriba) y el nivel que corresponde
a la intensidad del golpe, y lo toca con un volumen que también sigue esa intensidad. Por
eso:

- los archivos de cada **nivel** dan el *timbre* de los golpes suaves y fuertes (un golpe
  suave no es solo un golpe fuerte más bajo);
- el **volumen** lo pone la app. Normaliza cada archivo (pico a −1 dB más o menos), como hacía
  el grabador de SuperCollider. Si prefieres conservar las diferencias naturales, normaliza
  todo el juego a la vez, nunca cada archivo en una cantidad distinta.

## Grabar

- **Sala y micrófono**: una habitación silenciosa y con poco eco, el micrófono a 30–60 cm de
  la tabla. Un móvil sirve; un micrófono mejor, mejor. Si tu grabadora tiene reducción de
  ruido o ganancia automática, desactívalas.
- **Makilas**: las *makilak* con las que tocas.
- **Formato**: mono, 44,1 o 48 kHz, WAV de 16 o 24 bits. Si grabas en estéreo, pásalo a mono.
- **Por zona**: golpea varias veces el mismo sitio, de muy suave a muy fuerte, dejando que
  cada golpe suene hasta apagarse antes del siguiente (1–2 s entre golpes). Graba algunos
  golpes más de los que necesitas y quédate con los más limpios.
- Mantén la misma ganancia para todo el juego y comprueba que los golpes más fuertes no
  saturan.

## Cortar los golpes

Sirve cualquier editor de audio.

1. Abre la grabación de una zona.
2. En cada golpe, selecciona desde **unos milisegundos antes del ataque** (2–5 ms; no cortes
   el ataque) hasta donde el sonido se ha apagado (normalmente 0,3–1 s).
3. Pon un fade-out corto (20–50 ms) al final para que no haga clic. **No** pongas fade-in.
4. Normaliza a −1 dB.
5. Exporta en WAV con el nombre correcto. (Muchos editores pueden detectar los golpes,
   marcarlos y exportar cada uno en un archivo aparte de una vez; luego cambia los nombres.)

El silencio antes del ataque no afecta al tiempo (la app busca el ataque y lo coloca en su
sitio), pero ocupa espacio; las colas largas hacen que las frases de la máquina se emborronen.

## Cargar y comprobar

1. Pon todos los archivos en una carpeta (también se leen las subcarpetas).
2. En la app: **TABLAS → Cargar carpeta…** y elige la carpeta. La tarjeta muestra cuántas
   tablas y sonidos ha encontrado.
3. Pon en marcha el intérprete virtual o toca: la máquina responde ya con tus sonidos.

Por ahora un juego cargado de una carpeta no se recuerda al recargar la página (uno grabado en la app sí); las sesiones (paso 4) lo guardarán.

## Archivos más pequeños para la web

Para un juego que se va a descargar (por ejemplo, el juego por defecto de la web), haz una
copia en MP3, de más o menos una cuarta parte del tamaño, y guarda los WAV como original:

```bash
cd web/sounds && sh make-mp3.sh nombredeljuego     # → nombredeljuego-mp3/ con index.json
```
