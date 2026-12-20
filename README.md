# Fotone · laser tag tra cugini

Sparatutto in realtà aumentata che gira nel browser del telefono: la fotocamera è il mirino, il telefono (tenuto in orizzontale) è la pistola, la casa (o il giardino) è l’arena. Da 2 a 8 giocatori, su iPhone e Android, senza app, senza account, senza pubblicità.

## Metterlo online

La fotocamera funziona solo da un indirizzo `https://`, quindi la cartella va pubblicata su un hosting statico. Il più semplice è GitHub Pages:

1. Crea un repository su GitHub e carica tutti i file di questa cartella.
2. Vai in **Settings → Pages**, scegli **Deploy from a branch**, ramo `main`, cartella `/ (root)`.
3. Dopo un minuto il gioco è su `https://<tuo-utente>.github.io/<nome-repo>/`.

Sul telefono puoi poi fare “Aggiungi a Home” per aprirlo come un’app.

## Come si gioca

1. Uno crea la partita, gli altri entrano con il codice di 4 lettere o il QR.
2. Scegliete come riconoscervi:
   - **Bersagli stampati** (consigliato): ognuno attacca il foglio col suo numero su petto e schiena. Si stampano da “Stampa i bersagli”.
   - **Magliette colorate**: niente da stampare, ognuno indossa un colore diverso e lo registra nella sala d’attesa.
   - **Persone + posizione**: niente da stampare né magliette. Il gioco riconosce le persone e, con GPS e bussola dei telefoni, capisce a quale giocatore stai sparando: se colpisci qualcuno che non gioca non succede niente. Funziona all’aperto (al chiuso il GPS non è preciso). Le posizioni arrivano cifrate solo al telefono dell’host e non vengono salvate.
3. Ognuno sceglie un’arma (Pistola, Mitra, Cecchino, Pompa) e due gadget (Scudo, Medikit, Perforanti, Flashbang, Nastro).
4. Si gioca col telefono in orizzontale (il gioco si gira da solo, anche col blocco rotazione): a sinistra MIRA e RICARICA, a destra FUOCO e i colpi rimasti. Non c’è un mirino sullo schermo: senza mirare i colpi si disperdono, mirando vanno dove punta l’arma.
5. Modalità: Tutti contro tutti, A squadre, Zombie, Assalto. In più l’allenamento da soli contro i droni.
6. **Assalto** (squadre, una vita a testa): l’host scansiona prima le stanze della casa (almeno 2). A ogni partita esce a caso la stanza da difendere; i difensori hanno 10 secondi per arrivarci. Un attaccante porta il disinnescatore e lo piazza nella stanza tenendo premuto PIAZZA per 3 secondi (se viene eliminato, il disinnescatore resta a terra nella stanza dove si trovava e un compagno deve raccoglierlo); poi i difensori hanno 20 secondi per distruggerlo sparandogli. Con “Prova la mira” si vede in che stanza il telefono pensa di essere. Se il riconoscimento non funziona, si spegne “Controllo della stanza” e vale la parola dei giocatori.

Tutte le regole sono nella schermata “Come si gioca”.

## Come funziona dentro

- `js/host.js`: l’arbitro. Gira sul telefono di chi crea la stanza, controlla i colpi e manda lo stato a tutti.
- `js/net.js`: i telefoni si parlano tramite broker MQTT pubblici gratuiti (HiveMQ, EMQX, Mosquitto). Si collega a tutti insieme, così se uno non risponde si usano gli altri. Per provare in locale: `?broker=ws://localhost:8883`.
- `js/detect.js` e `js/aruco-worker.js`: riconoscimento dei bersagli stampati (libreria js-aruco2, codici AprilTag 16h5) e dei colori. In modalità magliette, il modello MediaPipe (scaricato da jsDelivr) controlla che nel mirino ci sia davvero una persona.
- `js/geo.js`: GPS e bussola per “Persone + posizione”: direzione della fotocamera, cifratura delle posizioni (ECDH + AES-GCM) e scelta del giocatore colpito, fatta dall’host.
- `js/weapon.js` e `js/weapon-art.js`: l’arma in prima persona, rinculo, fiammata, bossoli, traccianti e animazione di ricarica. La pistola usa le foto in `img/` (fianco, mira, vista laterale, caricatore e mano, sfondo tolto); le altre armi sono ancora disegni SVG.
- `js/drones.js`: allenamento con i droni; usa il giroscopio per tenerli fermi nella stanza.
- `js/rooms.js` e `js/defuser.js`: modalità Assalto. Ogni stanza scansionata diventa una trentina di impronte (vettori del modello MobileNet di MediaPipe, non foto), salvate sul telefono dell’host e mandate agli altri all’inizio; in partita ogni telefono confronta quello che inquadra con le impronte per capire in che stanza è. Il disinnescatore è disegnato sopra la fotocamera e, col giroscopio, resta fermo in un punto della stanza.
- Nessun dato viene salvato su un server: la partita vive nei telefoni dei giocatori.

Librerie incluse in `vendor/`: mqtt.js (MIT), js-aruco2 (MIT), qrcode-generator (MIT).
