# Fotone · laser tag tra cugini

Sparatutto in realtà aumentata che gira nel browser del telefono: la fotocamera è il mirino, il telefono (tenuto in orizzontale) è la pistola, la casa (o il giardino) è l’arena. Da 2 a 8 giocatori, su iPhone e Android, senza app, senza account, senza pubblicità.

## Metterlo online

La fotocamera funziona solo da un indirizzo `https://`, quindi la cartella va pubblicata su un hosting statico. Il più semplice è GitHub Pages:

1. Crea un repository su GitHub e carica tutti i file di questa cartella.
2. Vai in **Settings → Pages**, scegli **Deploy from a branch**, ramo `main`, cartella `/ (root)`.
3. Dopo un minuto il gioco è su `https://<tuo-utente>.github.io/<nome-repo>/`.

Sul telefono puoi poi fare “Aggiungi a Home” per aprirlo come un’app.

**Schermo intero su iPhone.** In una scheda di Safari una pagina web non può nascondere le barre di Safari, né ora e batteria in alto. Per giocare senza barre:

1. In Safari tocca Condividi (su iOS 26 è nel menu `···`), poi **Aggiungi alla schermata Home**, con **Apri come app web** attivo.
2. Apri Fotone dall’icona: niente barra dell’indirizzo e niente tasti.
3. Togli il **blocco rotazione** dal Centro di Controllo: col telefono davvero in orizzontale iOS nasconde anche ora e batteria.

Su iPhone in Safari la home mostra il pulsante **Schermo intero** con questi passi; la prima volta la guida si apre da sola. Su Android il gioco va a tutto schermo da solo al primo tocco in partita.

## Come si gioca

1. Uno crea la partita, gli altri entrano con il codice di 4 lettere o il QR.
2. Niente da stampare: il gioco riconosce la **sagoma** delle persone (testa, busto, braccia e gambe; in testa il danno è ×1,5). Conta solo chi tiene il telefono davanti a sé con due mani, come chi gioca: chi passa con le braccia giù o il telefono in tasca non prende colpi (l’host può spegnere il controllo con “Solo chi ha il telefono in mano”). Con un solo avversario il gioco sa già chi hai colpito; se siete di più, ognuno registra il colore della sua maglia (“Registra i vestiti”) e il gioco lo usa per capire chi è.
3. Ognuno sceglie un’arma (Pistola, Mitra, Cecchino, Pompa) e due gadget (Scudo, Medikit, Perforanti, Flashbang, Nastro).
4. Si gioca col telefono in orizzontale (il gioco si gira da solo, anche col blocco rotazione): a sinistra MIRA (finché lo tieni premuto) e RICARICA, a destra FUOCO e i colpi rimasti. Non c’è un mirino sullo schermo e nessun riquadro sulle persone: senza mirare i colpi si disperdono un po’ (poco con pistola e mitra), mirando vanno dove punta l’arma. Quando colpisci, il danno compare nel punto colpito e si somma; quando vieni colpito lo schermo diventa rosso.
5. Modalità: Tutti contro tutti, A squadre, Zombie, Assalto. In più l’allenamento da soli contro i droni.
6. **Assalto** (squadre, una vita a testa): l’host scansiona prima le stanze della casa (almeno 2). A ogni partita esce a caso la stanza da difendere; i difensori hanno 10 secondi per arrivarci. Un attaccante porta il disinnescatore e lo piazza nella stanza tenendo premuto PIAZZA per 3 secondi (se viene eliminato, il disinnescatore resta a terra nella stanza dove si trovava e un compagno deve raccoglierlo); poi i difensori hanno 20 secondi per distruggerlo sparandogli. Con “Prova la mira” si vede in che stanza il telefono pensa di essere. Se il riconoscimento non funziona, si spegne “Controllo della stanza” e vale la parola dei giocatori.

Tutte le regole sono nella schermata “Come si gioca”.

## Come funziona dentro

- `js/host.js`: l’arbitro. Gira sul telefono di chi crea la stanza, controlla i colpi e manda lo stato a tutti.
- `js/net.js`: i telefoni si parlano tramite broker MQTT pubblici gratuiti (HiveMQ, EMQX, Mosquitto). Si collega a tutti insieme, così se uno non risponde si usano gli altri. Per provare in locale: `?broker=ws://localhost:8883`.
- `js/sagoma.js` + `js/sagoma-worker.js` (usati da `js/detect.js`): riconoscimento della sagoma con MediaPipe (scaricato da jsDelivr e Google), in un thread a parte (Web Worker con OffscreenCanvas) così animazioni e tocchi restano fluidi; se il browser non lo permette, gira nel thread principale. Allo sparo si manda al thread l'immagine di quell'istante e il risultato arriva poco dopo. Un rilevatore di persone trova i riquadri; per ognuna, il modello della posa (BlazePose “full”) calcola scheletro e sagoma su un ritaglio alla risoluzione piena della fotocamera, coprendo di nero le persone già trovate così i vicini non si confondono. Il colpo vale solo se cade sulla parte del corpo che si vede (la sagoma, con un paio di pixel di tolleranza): se uno è dietro un divano o sporge solo la testa da un angolo, il divano e il muro non valgono. La testa è la parte di sagoma dentro un cerchio attorno alle orecchie. Se la sagoma non arriva (succede con la scheda grafica di alcuni iPhone: errore o immagine vuota, letta sia come numeri decimali sia come byte) per 3 analisi di fila, il modello della posa passa da solo al processore, dove la sagoma arriva sempre. Anche una sagoma che non combacia con lo scheletro (tutta piena, spostata) viene scartata. Nel frattempo il corpo si ricostruisce dallo scheletro con lo spessore vero: busto pieno tra spalle e fianchi, braccia e gambe come tubi larghi quanto un arto, mani, collo e testa (copre l'80-90% della sagoma vera; prima c'erano solo ossa sottili e il colpo entrava quasi solo sullo scheletro). Il controllo “telefono in mano” guarda polsi, mani e gomiti (mani vicine, all’altezza del petto o più su, braccia piegate, mani e avambracci visibili e non nascosti da qualcosa) e deve riuscire in almeno 2 delle ultime 4 analisi. Vale anche il telefono stesso: lo stesso rilevatore cerca i “cell phone”, e un telefono in orizzontale davanti al viso o al petto di una persona, visto 2 volte in 0,7 secondi, la rende giocatore (serve quando il telefono copre la faccia e lo scheletro è incerto). Una persona resta “giocatore” per 1,5 secondi dopo l’ultima volta; se intanto il gioco la segue senza perderla e ha gli stessi vestiti (colori del busto presi nel momento in cui teneva il telefono, con un margine per la luce diversa), resta giocatore fino a 12 secondi anche se abbassa il telefono, ricarica, si gira o corre. Se la perde di vista o i vestiti non sono quelli, si ricontrolla da capo. Le persone si seguono da un'analisi all'altra, ma senza mai scambiarle: se il telefono di chi gioca gira di più di 20° (giroscopio) o il riquadro cambia grandezza più di 3 volte (uno lontano e poi uno vicinissimo), o il busto raddoppia o si dimezza, è un'altra persona e si ricontrolla da capo (prima chi stava vicino “ereditava” il telefono di chi c'era un attimo prima). Scheletri e sagome non si vedono mai sullo schermo: servono solo a decidere i colpi. Con `?debug=1` compare in basso una riga con fotogrammi al secondo, tempo del riconoscimento (e se usa GPU o CPU), persone seguite con “sagoma N/M” (quante hanno la sagoma precisa su quante hanno lo scheletro) e misure dello schermo; con `?cpu=1` il riconoscimento non usa la scheda grafica; con `?noworker=1` gira nel thread principale (per confronto). I vecchi metodi (bersagli stampati con `js/aruco-worker.js`, magliette, GPS) sono ancora nel codice ma non più nel menu.
- `js/geo.js`: GPS e bussola per “Persone + posizione”: direzione della fotocamera, cifratura delle posizioni (ECDH + AES-GCM) e scelta del giocatore colpito, fatta dall’host.
- `js/weapon.js` e `js/weapon-art.js`: l’arma in prima persona, rinculo, fiammata, bossoli, traccianti e animazione di ricarica. La pistola usa le foto in `img/` (fianco, mira, vista laterale, caricatore e mano, sfondo tolto); le altre armi sono ancora disegni SVG.
- `js/drones.js`: allenamento con i droni; usa il giroscopio per tenerli fermi nella stanza.
- `js/rooms.js` e `js/defuser.js`: modalità Assalto. Ogni stanza scansionata diventa una trentina di impronte (vettori del modello MobileNet di MediaPipe, non foto), salvate sul telefono dell’host e mandate agli altri all’inizio; in partita ogni telefono confronta quello che inquadra con le impronte per capire in che stanza è. Il disinnescatore è disegnato sopra la fotocamera e, col giroscopio, resta fermo in un punto della stanza.
- Nessun dato viene salvato su un server: la partita vive nei telefoni dei giocatori.

Librerie incluse in `vendor/`: mqtt.js (MIT), js-aruco2 (MIT), qrcode-generator (MIT).

Vibrazione: su Android con `navigator.vibrate`. Su iPhone con un interruttore nascosto (`<input switch>`), che fa un piccolo “tic” quando cambia. Da iOS 26.5 il tic arriva solo se l'interruttore lo fa scattare un dito vero: sopra FUOCO, RICARICA e lo schermo c'è un'etichetta trasparente collegata all'interruttore, quindi ogni tocco con un dito solo dà un tic (al rilascio). Con due dita (MIRA + FUOCO) o quando colpisci qualcuno e vieni colpito, il tic “dal codice” funziona solo fino a iOS 26.4; serve “Feedback aptico di sistema” attivo nelle impostazioni dell'iPhone.

Suoni col silenzioso: su iPhone il gioco imposta `navigator.audioSession.type = 'playback'` (iOS 17 o più), così Safari non zittisce i suoni col tasto del silenzioso (la musica di altre app si ferma, come con un video). Sui modelli più vecchi tiene in riproduzione un `<audio>` muto, che ha lo stesso effetto. I file JavaScript e il CSS si caricano con `?v=N` così dopo un aggiornamento il telefono non mescola file vecchi e nuovi. A ogni modifica si aumentano insieme `?v=N`, `APP_VERSION` in `js/app.js` e `version.json`: all'apertura (fuori dalla partita) il gioco legge `version.json` e, se online c'è una versione più nuova di quella in memoria, ricarica la pagina da solo. Il numero si vede in fondo alla schermata iniziale.
