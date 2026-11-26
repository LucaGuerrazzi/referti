# Formato delle trascrizioni

Regole per trasformare un referto (PDF già oscurato) in un file Markdown leggibile da `tools/build_dati.py`.
**Da allegare all'inizio di ogni nuova sessione di trascrizione con Claude**, insieme a `dizionario_analiti.md`.

## Regole generali di trascrizione

- Trascrivere **esattamente** quanto scritto: niente arrotondamenti, niente conversioni di unità, niente correzioni dei refusi, niente riassunti.
- Ciò che non è leggibile si scrive `?` e va segnalato nell'elenco dei valori incerti.
- Non inserire dati anagrafici (nome, CF, data/luogo di nascita, indirizzo, codici utente, ID paziente).
- Non trascrivere i nomi dei medici (`medico: ""`).
- Data del documento = **data del prelievo / della prestazione** (per i laboratori: "presa in carico"), non la data di stampa.
- Ogni file nasce con `verificato: false`. Lo mette a `true` solo il paziente, dopo il confronto con l'originale.
- Valori citati in un documento senza referto originale (es. "glicemia 104" in una lettera) vanno nella tabella **Valori citati**, mai nella tabella **Valori**.
- Farmaci trovati nei documenti: segnalarli al paziente, non compilare `quadro_attuale.md` al suo posto.

## Nome del file e `id`

`AAAA-MM-GG_<tipo>_<descrizione-breve>.md` (l'`id` nel blocco iniziale coincide con il nome del file senza `.md`).
Esempi: `2025-03-14_esame_ematochimici`, `2025-06-02_visita_cardiologica`.

## Blocco iniziale (metadati)

```markdown
---
id: 2025-03-14_esame_ematochimici
data: 2025-03-14
tipo: esame            # esame | visita | dimissione | pronto_soccorso | vaccinazione
categoria: ematochimici  # ematochimici | feci | urine | imaging | endoscopia | cardiologia | chirurgia | ...
struttura: "Azienda sanitaria - Laboratorio analisi"
provenienza: "Centro prelievi (routine)"   # facoltativo
medico: ""
verificato: false
fonte: [Nome_del_file_redatto.pdf]
---
```

Campi facoltativi ammessi: `regime`, `ricovero_dal`, `ricovero_al`, `data_visita`, `data_rivalutazione`, `codice_priorita`.

## Sezioni (titoli `##`, sottosezioni `###`)

Usare i titoli seguenti quando pertinenti; l'app riconosce in particolare **Diagnosi** (alimenta l'elenco delle diagnosi) e le tabelle elencate sotto.

| Tipo | Sezioni tipiche |
|---|---|
| esame (laboratorio) | Valori · Risultati qualitativi · Note |
| esame (imaging/endoscopia) | Esame · Notizie cliniche / indicazioni · Referto · Conclusioni · Note |
| visita | Motivo · Anamnesi / sintomi riferiti · Esito / conclusioni · Diagnosi · Terapia o indicazioni · Controlli indicati · Note |
| dimissione | Diagnosi · Motivo del ricovero · Anamnesi / sintomi riferiti · Accertamenti riportati · Valori citati (fonte secondaria) · Interventi e procedure · Decorso · Terapia e indicazioni alla dimissione · Controlli indicati · Note |
| pronto_soccorso | Motivo dell'accesso · Anamnesi / sintomi riferiti · Esame obiettivo · Parametri · Attività e indagini · Diagnosi · Esito · Note |
| vaccinazione | Vaccinazioni · Note |

Nella sezione **Diagnosi** una diagnosi per riga, testo come nel documento. Se un documento contiene più momenti (es. prima visita e controllo), usare `## Visita del GG/MM/AAAA` con sottosezioni `###`.

## Tabelle riconosciute

Le intestazioni devono essere **esattamente** queste (l'ordine delle colonne conta solo per leggibilità).

**Valori** (anche per i parametri vitali del PS):
```markdown
| analita | valore | unita | rif_min | rif_max | rif_testo | flag | nome_originale |
|---|---|---|---|---|---|---|---|
| glucosio | 104 | mg/dL | 60 | 100 |  | H | Glucosio |
```
- `analita`: nome standard dal dizionario (aggiungere le voci nuove a `dizionario_analiti.md`).
- `valore`: con il punto decimale; ammessi `<30`, `>200`. Se non c'è un valore numerico (es. "Non eseguibile") la riga va in **Risultati qualitativi**.
- `rif_min` / `rif_max`: range del referto. "< 200" → solo `rif_max`; "> 40" → solo `rif_min`.
- `rif_testo`: riferimento scritto a parole ("assente", "<10 Negativo").
- `flag`: `H`/`L` solo se segnalato dal laboratorio (simboli `>`/`<` accanto al valore). Se vuoto, l'app lo calcola dal range e lo marca con `*`.
- Unità del laboratorio così come sono (es. `x10^9/L`, `g/L`, `L/L`).
- Percentuali della formula leucocitaria: `neutrofili_perc`, ecc., senza range se il referto non lo riporta.
- Urine: prefisso `urine_`; elettroforesi: prefisso `ef_`.

**Risultati qualitativi**:
```markdown
| esame | esito | riferimento |
|---|---|---|
| Ricerca sangue occulto | Negativa |  |
```

**Controlli indicati**:
```markdown
| controllo | indicazione_testuale | giorni_da_data_documento |
|---|---|---|
| ecografia di controllo | tra 3 mesi | 90 |
```
- `giorni_da_data_documento`: `90`, intervallo `5-15`, `90+` (dopo), vuoto se senza tempistica.
- Colonne facoltative che può aggiungere il paziente: `stato` (es. "eseguito") ed `eseguito_il` (AAAA-MM-GG). L'app non deduce mai da sola se un controllo è stato fatto.

**Valori citati (fonte secondaria)** — esclusi dai grafici:
```markdown
| data_citata | analita | valore | unita | nome_originale |
|---|---|---|---|---|
| 2024-12 | glucosio | 104 |  | glicemia |
```

**Vaccinazioni**:
```markdown
| data_somministrazione | vaccino | nome_commerciale | codice_aic | dose | lotto | data_accanto_al_lotto | prossimo_richiamo |
|---|---|---|---|---|---|---|---|
```
`prossimo_richiamo` solo se scritto nel certificato.

Altre tabelle (procedure, farmaci somministrati durante un esame, …) sono ammesse: l'app le mostra così come sono.

## Cosa restituire al paziente per ogni lotto

1. I file `.md`.
2. L'elenco dei **valori incerti** da controllare sull'originale.
3. Le **nuove voci** del dizionario degli analiti.
4. Gli **identificativi personali** rimasti visibili nei PDF (da aggiungere a `termini_sensibili.txt`).
5. I **farmaci** citati, da confrontare con `quadro_attuale.md`.
6. Le **incongruenze** tra documenti e i documenti citati ma non ricevuti.
