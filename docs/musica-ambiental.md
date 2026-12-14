# Música ambiental suave

La topbar permite iniciar y pausar una pista instrumental en bucle, silenciarla y ajustar su volumen. El volumen predeterminado es 15 %. La música no comienza automáticamente: el usuario debe iniciar la reproducción, y si la había dejado activa, el navegador puede reanudarla después de la primera interacción.

Las preferencias se guardan en `localStorage` con la clave `nova.ambientMusic` y el formato `{ "enabled": false, "volume": 0.15, "muted": false }`. El provider vive dentro de `AppShell`, por lo que navegar entre sus rutas no reinicia la pista. Al desmontarse, pausa y libera el elemento de audio sin borrar las preferencias.

La pista está en `frontend/public/audio/ambiente.mp3`: «Hypnotic ambient electronic music by MusicLM», clip de 20 segundos generado con MusicLM a partir del prompt «hypnotic ambient electronic music». Wikimedia Commons lo identifica como dominio público por ser una obra generada por algoritmo/IA: [ficha y licencia](https://commons.wikimedia.org/wiki/File:Hypnotic_ambient_electronic_music_by_MusicLM.mp3). Commons advierte que puede existir riesgo de elementos derivados de datos de entrenamiento; el clip se eligió por su clasificación pública y no se presenta como una grabación humana original.

Durante una celebración con sonido propio en el POS (cumpleaños, venta completada o hito de fidelidad) la música ambiental se pausa sin cambiar la preferencia guardada, y se reanuda al cerrarse la última celebración si estaba sonando. Si el usuario la había pausado, no se inicia. El hook `useAmbientMusicHold(activo)` implementa esa pausa y no hace nada fuera del provider.
