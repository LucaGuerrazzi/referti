# Referti — archivio personale di esami e visite

Web app per consultare referti, vedere l'andamento degli esami nel tempo, creare PDF per il medico e preparare una sintesi da discutere con Claude.

**Questo repository contiene solo codice.** I dati sanitari non passano mai da qui: restano in una cartella locale sul PC e arrivano all'app come file cifrato (`dati_referti.enc`), che il browser decifra in memoria con la tua passphrase.

## Struttura

```
docs/                     l'app (pubblicata con GitHub Pages)
  index.html, app.js, style.css, sw.js, manifest.webmanifest, icon.svg
tools/
  redigi_referti.py       oscura i dati anagrafici nei PDF (PyMuPDF)
  build_dati.py           trascrizioni .md -> dati_referti.enc (cryptography)
  termini_sensibili.esempio.txt
esempi/
  quadro_attuale.esempio.md
FORMATO.md                regole di trascrizione (da dare a Claude a ogni nuova sessione)
```

La cartella dei dati, **fuori da questo repository** (es. `C:\...\Esperimenti\referti\`):

```
referti\
├─ termini_sensibili.txt     ← mai su GitHub
├─ quadro_attuale.md         ← farmaci e allergie, lo aggiorni tu
├─ referti_originali\        ← PDF dal Fascicolo
├─ referti_redatti\          ← PDF oscurati (output di redigi_referti.py)
├─ trascrizioni\             ← un .md per documento + dizionario_analiti.md
└─ dati_referti.enc          ← file cifrato da caricare nell'app
```

## Prima installazione

1. Crea su GitHub un repository **pubblico** (es. `referti-app`) e carica questi file.
2. *Settings → Pages → Build and deployment*: **Deploy from a branch**, branch `main`, cartella **`/docs`**.
3. Dopo qualche minuto l'app è su `https://<utente>.github.io/referti-app/`. Chi apre l'indirizzo vede solo la schermata di sblocco: senza il tuo file e la passphrase non c'è nulla.
4. Sul PC: `python -m pip install pymupdf cryptography`.
5. Sul telefono: apri l'indirizzo in Chrome → menu ⋮ → **Aggiungi a schermata Home** (funziona anche offline).

## Generare il file dati

Dalla cartella dei dati:

```powershell
python <percorso-repo>\tools\build_dati.py --controlla   # solo verifica: elenca avvisi, non scrive nulla
python <percorso-repo>\tools\build_dati.py               # chiede la passphrase e scrive dati_referti.enc
```

- **Passphrase**: almeno 12 caratteri, meglio una frase di 4–5 parole. Non viene salvata da nessuna parte. Se la perdi, rigeneri il file dalle trascrizioni con una nuova passphrase.
- Copia `dati_referti.enc` sul telefono con qualsiasi mezzo (cavo, cloud, email a te stesso): è cifrato con AES-256-GCM.
- Nell'app: scegli il file, inserisci la passphrase. Con "Tieni il file cifrato su questo dispositivo" non devi ricaricarlo ogni volta (resta salvato solo il file cifrato, mai la passphrase).
- L'app si blocca da sola dopo 15 minuti di inattività o 5 minuti in secondo piano.
- **Sblocco con impronta** (facoltativo, per dispositivo): dopo lo sblocco con la passphrase tocca **Impronta → Attiva**. Viene creato un passkey "Referti" (sul telefono in Gestore password di Google) e la passphrase viene salvata sul dispositivo cifrata con un segreto che il passkey restituisce solo dopo l'impronta (estensione WebAuthn PRF). Da quel momento la sicurezza è quella del blocco del dispositivo. Se rigeneri il file con un'altra passphrase, disattiva e riattiva l'impronta. Funziona solo dove browser e gestore di passkey supportano PRF (Chrome su Android con Gestore password di Google; su Windows serve Windows 11 aggiornato).

## Aggiungere nuovi referti

1. Scarica i PDF dal Fascicolo in `referti_originali\`.
2. `python <repo>\tools\redigi_referti.py referti_originali referti_redatti` e controlla il report (prova seleziona/copia sui riquadri neri).
3. In una nuova chat con Claude allega **`FORMATO.md`** e **`dizionario_analiti.md`**, poi i PDF redatti.
4. Metti i `.md` ricevuti in `trascrizioni\`, confrontali con gli originali e porta `verificato: false` a `true`.
5. Rigenera `dati_referti.enc` e ricaricalo nell'app.

## Uso dell'app

- **Filtri** (valgono per schermo e PDF): periodo (12/24 mesi, tutto, date), solo valori fuori range, tipi di documento, analiti. Le combinazioni usate spesso si salvano come "filtri salvati".
- **Documenti**: elenco cronologico con dettaglio. La casella **PDF** su ogni documento permette di creare un PDF solo con i documenti scelti.
- **Andamenti**: un grafico per analita con la banda del range di riferimento; con "solo fuori range" compaiono gli analiti con almeno un valore fuori range nel periodo, con tutti i loro punti. Unità diverse non vengono mai mescolate.
- **Promemoria** (calcolato dal codice, su tutti i dati): valori fuori range all'ultima misura, tendenze nelle ultime 3 misure, controlli indicati nei documenti con data prevista. "Data superata" non significa "non fatto": per segnarlo aggiungi `stato`/`eseguito_il` nella tabella dei controlli del `.md`.
- **Sintesi**: prepara un testo (istruzioni + dati) da incollare in una chat con Claude. L'app non lo invia da nessuna parte.
- **PDF**: scegli il contenuto, poi *Stampa → Salva come PDF* e condividi il file.

## Sicurezza: cosa sapere

- Cifratura: PBKDF2-HMAC-SHA256 (600.000 iterazioni) + AES-256-GCM, decifratura con WebCrypto nel browser.
- L'app non fa richieste di rete con i dati (Content-Security-Policy restrittiva, nessuna libreria esterna).
- Restano in chiaro **sul dispositivo**: i PDF che generi, il testo della sintesi negli appunti, e le trascrizioni nella cartella dati del PC (tienila su un disco cifrato, es. BitLocker).
- I filtri salvati sono nel browser del singolo dispositivo e non contengono dati sanitari.
