#!/usr/bin/env python3
"""
redigi_referti.py — Redazione vera (rimozione del testo, non copertura) dei dati
anagrafici nei PDF dei referti, prima di condividerli.

Cosa fa, per ogni PDF della cartella di input:
  1. cerca i termini del file `termini_sensibili.txt` (nome, cognome, indirizzo,
     data di nascita, ID paziente...) senza distinguere maiuscole/minuscole;
  2. cerca in automatico codice fiscale (anche con omocodia) e numero di
     tessera sanitaria (20 cifre che iniziano con 80380);
  3. applica la redazione: il testo sotto i riquadri viene ELIMINATO dal file;
  4. cancella i metadati (autore, titolo, oggetto, XMP);
  5. salva <nome>_redatto.pdf nella cartella di output;
  6. riapre il file salvato e controlla che nessun termine sia ancora estraibile;
  7. scrive un report CSV con l'esito di ogni file.

Esiti nel report:
  OK              redazioni applicate, verifica superata
  NESSUNA_MATCH   nessun termine trovato: controlla a mano (formato diverso?)
  SCANSIONE       pagine senza testo (immagini): lo script non può oscurarle
  RESIDUI         dopo il salvataggio qualche termine è ancora estraibile: NON usare
  PROTETTO        PDF protetto da password: non elaborato
  ERRORE          eccezione durante l'elaborazione

Requisiti: Python 3.9+, PyMuPDF  ->  pip install pymupdf

Uso (da terminale di VS Code):
  python redigi_referti.py <cartella_input> <cartella_output>
  python redigi_referti.py referti_originali referti_redatti --termini termini_sensibili.txt

Il file dei termini contiene dati sensibili: tienilo FUORI da qualunque
repository o aggiungilo a .gitignore.
"""

from __future__ import annotations

import argparse
import csv
import re
import sys
from pathlib import Path

try:
    import pymupdf as fitz  # PyMuPDF >= 1.24: nome attuale del modulo
except ImportError:
    try:
        import fitz  # nome storico, deprecato nelle versioni recenti
    except ImportError:
        sys.exit("PyMuPDF non installato. Esegui:  python -m pip install pymupdf")

# Codice fiscale persona fisica, con caratteri di omocodia (LMNPQRSTUV al posto delle cifre).
OMO = "[0-9LMNPQRSTUV]"
RE_CODICE_FISCALE = re.compile(
    rf"(?<![A-Z0-9])[A-Z]{{6}}{OMO}{{2}}[ABCDEHLMPRST]{OMO}{{2}}[A-Z]{OMO}{{3}}[A-Z](?![A-Z0-9])",
    re.IGNORECASE,
)
# Numero tessera sanitaria (TS-CNS): 20 cifre che iniziano con 80380, anche con spazi.
RE_TESSERA = re.compile(r"\b8\s?0\s?3\s?8\s?0(?:\s?\d){15}\b")

PATTERN_AUTOMATICI = {"codice_fiscale": RE_CODICE_FISCALE, "tessera_sanitaria": RE_TESSERA}


def carica_termini(percorso: Path) -> list[str]:
    if not percorso.exists():
        sys.exit(
            f"File dei termini non trovato: {percorso}\n"
            "Crealo con un termine per riga (es. cognome, nome, indirizzo, "
            "data di nascita in tutti i formati usati: 15/03/1970, 15-03-1970...)."
        )
    termini = []
    for riga in percorso.read_text(encoding="utf-8").splitlines():
        riga = riga.strip()
        if riga and not riga.startswith("#"):
            termini.append(riga)
    # Più lunghi prima: "Via Roma 12" va cercato prima di "Roma".
    return sorted(set(termini), key=len, reverse=True)


def trova_occorrenze(pagina: "fitz.Page", termini: list[str]) -> list[tuple[str, "fitz.Rect"]]:
    """Restituisce (etichetta, rettangolo) per ogni occorrenza da oscurare nella pagina."""
    trovati: list[tuple[str, fitz.Rect]] = []

    for termine in termini:
        for rect in pagina.search_for(termine):  # search_for non distingue maiuscole/minuscole
            trovati.append(("termine", rect))

    testo = pagina.get_text("text")
    for etichetta, regex in PATTERN_AUTOMATICI.items():
        for m in regex.finditer(testo):
            stringa = m.group(0)
            rects = pagina.search_for(stringa)
            if not rects and " " in stringa:
                # Le cifre possono essere distribuite in parole separate: le cerca una a una.
                for pezzo in stringa.split():
                    rects.extend(pagina.search_for(pezzo))
            for rect in rects:
                trovati.append((etichetta, rect))
    return trovati


def termini_residui(doc: "fitz.Document", termini: list[str]) -> list[str]:
    """Verifica sul file salvato: quali termini/pattern sono ancora estraibili."""
    residui = set()
    for pagina in doc:
        testo = pagina.get_text("text")
        testo_low = testo.lower()
        for t in termini:
            if t.lower() in testo_low:
                residui.add(t)
        for etichetta, regex in PATTERN_AUTOMATICI.items():
            if regex.search(testo):
                residui.add(etichetta)
    return sorted(residui)


def elabora(pdf_in: Path, cartella_out: Path, termini: list[str]) -> dict:
    esito = {
        "file": pdf_in.name,
        "esito": "",
        "pagine": 0,
        "redazioni": 0,
        "pagine_senza_testo": "",
        "dettaglio": "",
    }
    try:
        doc = fitz.open(pdf_in)
    except Exception as e:  # noqa: BLE001
        esito.update(esito="ERRORE", dettaglio=f"apertura: {e}")
        return esito

    try:
        if doc.needs_pass:
            esito.update(esito="PROTETTO", dettaglio="PDF protetto da password")
            return esito

        esito["pagine"] = doc.page_count
        pagine_senza_testo = []
        conteggio = {"termine": 0, "codice_fiscale": 0, "tessera_sanitaria": 0}

        for i, pagina in enumerate(doc, start=1):
            if not pagina.get_text("text").strip():
                pagine_senza_testo.append(str(i))
                continue
            for etichetta, rect in trova_occorrenze(pagina, termini):
                pagina.add_redact_annot(rect, fill=(0, 0, 0))
                conteggio[etichetta] += 1
            # Elimina testo e pixel di immagine sotto i riquadri; lascia intatta la grafica vettoriale.
            pagina.apply_redactions(images=fitz.PDF_REDACT_IMAGE_PIXELS)

        totale = sum(conteggio.values())
        esito["redazioni"] = totale
        esito["pagine_senza_testo"] = ",".join(pagine_senza_testo)
        esito["dettaglio"] = ", ".join(f"{k}={v}" for k, v in conteggio.items() if v)

        # Metadati: info dictionary e XMP.
        doc.set_metadata({})
        doc.del_xml_metadata()

        pdf_out = cartella_out / f"{pdf_in.stem}_redatto.pdf"
        # garbage=4 + clean rimuovono gli oggetti non più referenziati (il testo eliminato).
        doc.save(pdf_out, garbage=4, deflate=True, clean=True)
    except Exception as e:  # noqa: BLE001
        esito.update(esito="ERRORE", dettaglio=str(e))
        return esito
    finally:
        doc.close()

    # Verifica indipendente sul file appena scritto.
    with fitz.open(pdf_out) as verifica:
        residui = termini_residui(verifica, termini)

    if residui:
        esito["esito"] = "RESIDUI"
        esito["dettaglio"] += f" | ancora estraibili: {', '.join(residui)}"
    elif pagine_senza_testo:
        esito["esito"] = "SCANSIONE"
    elif totale == 0:
        esito["esito"] = "NESSUNA_MATCH"
    else:
        esito["esito"] = "OK"
    return esito


def main() -> None:
    parser = argparse.ArgumentParser(description="Redazione dei dati anagrafici nei PDF dei referti.")
    parser.add_argument("input", type=Path, help="cartella con i PDF originali")
    parser.add_argument("output", type=Path, help="cartella dove scrivere i PDF redatti e il report")
    parser.add_argument(
        "--termini",
        type=Path,
        default=Path("termini_sensibili.txt"),
        help="file con un termine sensibile per riga (default: termini_sensibili.txt)",
    )
    args = parser.parse_args()

    if not args.input.is_dir():
        sys.exit(f"Cartella di input non trovata: {args.input}")
    if args.input.resolve() == args.output.resolve():
        sys.exit("Input e output devono essere cartelle diverse: gli originali non vanno toccati.")
    args.output.mkdir(parents=True, exist_ok=True)

    termini = carica_termini(args.termini)
    pdfs = sorted(p for p in args.input.iterdir() if p.suffix.lower() == ".pdf")
    if not pdfs:
        sys.exit(f"Nessun PDF in {args.input}")

    risultati = [elabora(p, args.output, termini) for p in pdfs]

    report = args.output / "report_redazione.csv"
    with report.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=list(risultati[0].keys()), delimiter=";")
        writer.writeheader()
        writer.writerows(risultati)

    riepilogo: dict[str, int] = {}
    for r in risultati:
        riepilogo[r["esito"]] = riepilogo.get(r["esito"], 0) + 1
        if r["esito"] != "OK":
            print(f"[{r['esito']}] {r['file']}  {r['dettaglio']}  pagine senza testo: {r['pagine_senza_testo'] or '-'}")
    print(f"\nFile elaborati: {len(risultati)}  ->  " + ", ".join(f"{k}: {v}" for k, v in sorted(riepilogo.items())))
    print(f"Report: {report}")
    print("Prima di caricare un file 'OK', aprilo e prova seleziona/copia sulle zone oscurate.")


if __name__ == "__main__":
    main()
