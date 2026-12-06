// SPDX-License-Identifier: GPL-3.0-or-later
// Txalaparta — UI translations. Keys are the English text. Basque comes in a later step.
(function () {
  const ES = {
    'Listen': 'Escuchar', 'Answer': 'Responder', 'Reset': 'Reiniciar', 'Vol': 'Vol', 'Rec WAV': 'Grabar WAV', 'Stop rec': 'Parar',
    'Help': 'Ayuda', 'Hide panel': 'Ocultar panel', 'Show panel': 'Mostrar panel',
    'bar': 'compás', 'bars/min': 'compases/min', 'hits': 'golpes', 'HIT': 'GOLPE', 'PHRASE': 'FRASE', 'HUTSUNE': 'HUTSUNE',
    'Machine': 'Máquina', 'following': 'sigue', 'keeping the base': 'mantiene la base', 'proposing': 'propone',
    'imitating': 'imita', 'memory': 'memoria', 'waiting for the tempo…': 'esperando al tempo…', 'not answering': 'no responde',
    'listening off': 'sin escuchar',
    'figure': 'figura', 'speed up': 'acelerar', 'louder': 'más fuerte', 'softer': 'más suave',
    'accepted': 'aceptada', 'rejected': 'rechazada',
    'ANSWER': 'RESPUESTA', 'Mode': 'Modo', 'Intention': 'Intención', 'Imitation': 'Imitación',
    'Memory': 'Memoria', 'Memory 1 bar': 'Memoria 1 compás', 'Memory 2 bars': 'Memoria 2 compases',
    'Initiative': 'Iniciativa', 'Timing': 'Momento', 'Detect hutsunes': 'Detectar hutsunes',
    'MEMORY': 'MEMORIA', 'Learn': 'Aprender', 'Clear': 'Borrar', 'Sure?': '¿Seguro?', 'Export': 'Exportar', 'Import': 'Importar',
    'phrases learnt': 'frases aprendidas',
    'INPUT': 'ENTRADA', 'Source': 'Fuente', 'Microphone': 'Micrófono', 'Virtual player': 'Intérprete virtual',
    'Threshold': 'Umbral', 'Min. level': 'Nivel mínimo', 'Round trip': 'Ida y vuelta', 'Measure': 'Medir',
    'Ignore own sound': 'Ignorar su propio sonido', 'Auto latency': 'Latencia automática',
    'VIRTUAL PLAYER': 'INTÉRPRETE VIRTUAL', 'Play': 'Tocar', 'Stop': 'Parar', 'Tempo': 'Tempo', 'Style': 'Estilo',
    'steady (2 hits)': 'estable (2 golpes)', 'varied': 'variado', 'improviser': 'improvisa', 'Follows the machine': 'Sigue a la máquina',
    'Direct (no speaker)': 'Directo (sin altavoz)',
    'PLANKS': 'TABLAS', 'Sample set': 'Juego de sonidos', 'Load folder…': 'Cargar carpeta…', 'How to record them': 'Cómo grabarlos', 'planks': 'tablas', 'sounds': 'sonidos',
    'SETTINGS': 'AJUSTES', 'Language': 'Idioma',
    'Score': 'Partitura', 'Planks': 'Tablas', 'Groups': 'Grupos', 'Zoom': 'Zoom',
    'human': 'humano', 'machine': 'máquina',
    'Measuring latency… keep quiet': 'Midiendo la latencia… silencio, por favor',
    'Latency: no hits heard. Turn the volume up.': 'Latencia: no se ha oído ningún golpe. Sube el volumen.',
    'Round trip measured': 'Ida y vuelta medida',
    'Microphone not available': 'Micrófono no disponible',
    'Memory cleared': 'Memoria borrada', 'Memory exported': 'Memoria exportada', 'Memory imported': 'Memoria importada',
    'Not a Txalaparta memory file': 'No es un archivo de memoria de Txalaparta',
    'Sample set loaded': 'Juego de sonidos cargado', 'No plankPZL sound files (.wav, .mp3…) in that folder': 'No hay archivos de sonido plankPZL (.wav, .mp3…) en esa carpeta',
    'Recording saved': 'Grabación guardada', 'Start audio': 'Activar audio',
    'Silence: tempo reset': 'Silencio: tempo reiniciado',
    'Record my txalaparta…': 'Grabar mi txalaparta…', 'Record my txalaparta': 'Grabar mi txalaparta', 'Default sounds': 'Sonidos por defecto',
    'Plank recognition': 'Reconocimiento de tablas', 'off': 'apagado', 'Plank': 'Tabla', 'Record': 'Grabar', 'Again': 'Repetir',
    'not recorded': 'sin grabar', 'Test recognition': 'Probar reconocimiento', 'Hit any plank': 'Golpea cualquier tabla',
    'Use these sounds': 'Usar estos sonidos', 'Download (.zip)': 'Descargar (.zip)', 'Close': 'Cerrar', 'my txalaparta': 'mi txalaparta',
    'Start audio first': 'Primero activa el audio', 'Record at least two planks first': 'Primero graba al menos dos tablas',
    'Record at least one plank first': 'Primero graba al menos una tabla', 'Only %n hits: record this plank again': 'Solo %n golpes: graba otra vez esta tabla',
    'calib-intro': 'Para cada tabla: pulsa Grabar y golpéala unas 8–12 veces, de muy suave a muy fuerte, dejando que cada golpe suene hasta apagarse. Golpea donde sueles tocar. Se para sola a los 12 golpes. En silencio, sin que suene nada más. Con esos golpes la máquina tocará con tu txalaparta y reconocerá qué tabla tocas.',
    'Proposal': 'Propuesta', 'Loading sounds': 'Cargando sonidos', 'Starting…': 'Arrancando…', 'Could not load the sounds': 'No se han podido cargar los sonidos',
    'open the app from an https:// address': 'abre la app desde una dirección https://',
    'virtual player direct: microphone off': 'intérprete virtual directo: micrófono apagado',
  };
  const tables = { en: {}, es: ES };
  let lang = 'en';
  try { lang = localStorage.getItem('txala-lang') || (navigator.language || 'en').slice(0, 2); } catch (e) {}
  if (!tables[lang]) lang = 'en';
  const EN = { 'calib-intro': 'For each plank: press Record and hit it about 8–12 times, from very soft to very loud, letting each hit ring out. Hit where you usually play. It stops by itself after 12 hits. Keep everything else quiet. With these hits the machine will play with your txalaparta and recognise which plank you hit.' };
  tables.en = EN;
  const t = (s) => (tables[lang] && tables[lang][s]) || s;
  function apply (root = document) {
    root.querySelectorAll('[data-t]').forEach(el => { el.textContent = t(el.dataset.t); });
    root.querySelectorAll('[data-tt]').forEach(el => { el.title = t(el.dataset.tt); });
    document.documentElement.lang = lang;
  }
  function setLang (l) { lang = tables[l] ? l : 'en'; try { localStorage.setItem('txala-lang', lang); } catch (e) {} apply(); }
  globalThis.I18N = { t, apply, setLang, get lang () { return lang; }, langs: [['en', 'English'], ['es', 'Castellano']] };
})();
