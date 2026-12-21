# Collegare Apple Salute all'app Coach

Con questa guida i dati del tuo Apple Watch arrivano da soli nell'app, più volte al giorno e alla fine di ogni allenamento. In base a questi dati l'app regola intensità e calorie.

I passaggi sono tre:
- la parte A una volta sola, al computer, insieme a Claude;
- la parte B e la parte C sul telefono.

---

## A. Il servizio dati (al computer, una volta sola)

1. Su https://dash.cloudflare.com vai su **Storage e database → KV → Crea**. Chiamalo `coach-dati` e copia il suo **ID**: lo inserisce Claude nel file `wrangler.jsonc`.
2. Vai su **Workers e Pages → Crea → Importa un repository** e scegli il repository `coach`. Il comando di deploy è `npx wrangler deploy`.
3. Dopo la pubblicazione apri **Impostazioni → Variabili e segreti → Aggiungi → Segreto**. Nome `CHIAVE`; come valore una parola lunga che inventi tu, per esempio una frase senza spazi. **Non mandarla in chat.**
4. Copia l'indirizzo del servizio (finisce con `.workers.dev`). Nell'app vai su **Impostazioni → Dati di Apple Salute** e inserisci l'indirizzo e la chiave. Poi premi **Salva e prova**.

---

## B. Il comando rapido "Salute in Coach" (sul telefono)

Apri **Comandi Rapidi → +** e chiama il comando esattamente **Salute in Coach**. Aggiungi le azioni in questo ordine. Usa la barra di ricerca delle azioni, scrivendo per esempio "Salute".

1. **Trova campioni di Salute**: tipo *Frequenza cardiaca a riposo*, ordina per *Data di inizio*, *dal più recente*, limite **1**.
2. **Trova campioni di Salute**: tipo *Variabilità della frequenza cardiaca*, stesso ordine, limite **1**.
3. **Trova campioni di Salute**: tipo *Passi*, *Data di inizio è oggi*. Poi l'azione **Calcola statistiche** → *Somma*.
4. **Trova campioni di Salute**: tipo *Energia attiva*, *Data di inizio è oggi*. Poi **Calcola statistiche** → *Somma*.
5. **Trova campioni di Salute**: tipo *Peso*, dal più recente, limite **1**.
6. **Trova campioni di Salute**: tipo *Analisi del sonno*, *Data di inizio è nelle ultime 18 ore*, *Valore è Addormentato*. Poi **Calcola statistiche** → *Somma*, sulla durata in ore.
7. **Dizionario**, con queste chiavi; il valore di ognuna è il risultato dell'azione con lo stesso numero:
   - `fc` → 1
   - `hrv` → 2
   - `passi` → 3
   - `kcal` → 4
   - `peso` → 5
   - `sonno` → 6
8. **Ottieni contenuto dell'URL**:
   - URL: l'indirizzo del servizio + `/salute`, per esempio `https://coach-dati.xxx.workers.dev/salute`;
   - Metodo: **POST**;
   - Intestazioni: `X-Chiave` = la tua chiave segreta;
   - Corpo della richiesta: **File** → il Dizionario del punto 7.

Premi ▶︎ per provarlo. La prima volta iPhone ti chiede il permesso di leggere Salute: rispondi **Consenti** per tutti i tipi di dato.

Se un'azione non si chiama esattamente così, mandami uno screenshot.

---

## C. Le automazioni: l'aggiornamento senza toccare niente

In **Comandi Rapidi → Automazioni → +** crea queste automazioni. In ognuna scegli **Esegui immediatamente** e come azione **Esegui comando rapido → Salute in Coach**:

1. **Ora del giorno** alle 7:00, tutti i giorni (sonno e battito a riposo della notte);
2. **Ora del giorno** alle 13:00;
3. **Ora del giorno** alle 20:00;
4. **Allenamento su Apple Watch → Termina** (subito dopo ogni allenamento), se nel tuo iPhone c'è questa voce.

In più, quando apri l'app, il pulsante **Aggiorna da Apple Salute** lo esegue subito.

---

## Cosa fa l'app con i dati

- **Stato del corpo:** verde, giallo o rosso. Lo calcola da sonno, battito a riposo e variabilità cardiaca, confrontati con la tua media delle ultime 3 settimane, e dal turno di notte.
  - **Giallo:** una serie in meno e le versioni più facili degli esercizi.
  - **Rosso:** al posto della forza, solo recupero.
  - **Battito a riposo sopra 100:** ti dice di sentire il medico.
- **Calorie di oggi per Yazio:** si parte da 1.600 kcal.
  - Giorno di forza: +50. Giorno senza forza o di recupero: −50.
  - Più di 500 kcal di movimento: +100.
  - Se cali più di 1 kg a settimana: +100.
  - Se il peso è fermo da 3 settimane: −100.
  - Le proteine restano sempre a 120 g.
- **Coach:** tutti questi dati vanno anche nel riassunto che incolli al coach in Claude.

I valori dell'app non sono istantanei: si aggiornano a ogni automazione, a ogni allenamento finito e quando premi il pulsante. Il battito in diretta durante l'allenamento lo vedi sull'Apple Watch.
