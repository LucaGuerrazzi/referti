#!/usr/bin/env python3
"""
build_dati.py — Converte le trascrizioni Markdown dei referti in un unico file
di dati CIFRATO, da caricare nell'app.

Legge:
  - la cartella delle trascrizioni (*.md, un file per referto/visita)
  - dizionario_analiti.md (nella stessa cartella delle trascrizioni)
  - quadro_attuale.md (farmaci e allergie, compilato a mano)

Produce:
  - dati_referti.enc  (JSON cifrato con AES-256-GCM, chiave derivata dalla
    passphrase con PBKDF2-HMAC-SHA256, 600.000 iterazioni)

La passphrase viene chiesta a terminale (non passa dalla riga di comando, quindi
non finisce nella cronologia della shell). Senza passphrase il file è illeggibile:
se la perdi, rigeneri il file dalle trascrizioni con una nuova passphrase.

Requisiti: Python 3.9+, cryptography  ->  python -m pip install cryptography

Uso (dalla cartella dei dati, es. referti\\):
  python <repo>\\tools\\build_dati.py                      # usa i percorsi di default
  python <repo>\\tools\\build_dati.py --controlla          # solo verifica, non scrive nulla
  python <repo>\\tools\\build_dati.py --trascrizioni trascrizioni --quadro quadro_attuale.md --out dati_referti.enc
"""

from __future__ import annotations

import argparse
import base64
import datetime as dt
import getpass
import json
import os
import re
import sys
from pathlib import Path

PBKDF2_ITERAZIONI = 600_000
GIORNI_QUADRO_VECCHIO = 90

# ---------------------------------------------------------------- parsing base

def leggi_frontmatter(testo: str) -> tuple[dict, str]:
    """Separa il blocco --- ... --- iniziale dal corpo. Sottoinsieme minimo di YAML."""
    if not testo.startswith("---"):
        return {}, testo
    parti = testo.split("\n")
    meta, fine = {}, None
    for i, riga in enumerate(parti[1:], start=1):
        if riga.strip() == "---":
            fine = i
            break
        if not riga.strip() or riga.strip().startswith("#"):
            continue
        if ":" not in riga:
            continue
        chiave, valore = riga.split(":", 1)
        meta[chiave.strip()] = converti_valore(valore.strip())
    if fine is None:
        return {}, testo
    return meta, "\n".join(parti[fine + 1:])


def converti_valore(v: str):
    v = re.sub(r"\s+#.*$", "", v) if not v.startswith('"') else v
    if v.startswith('"') and v.endswith('"'):
        return v[1:-1]
    if v.startswith("[") and v.endswith("]"):
        return [x.strip().strip('"') for x in v[1:-1].split(",") if x.strip()]
    if v.lower() == "true":
        return True
    if v.lower() == "false":
        return False
    return v


def leggi_tabella(righe: list[str]) -> list[dict]:
    celle = [[c.strip() for c in r.strip().strip("|").split("|")] for r in righe]
    if len(celle) < 2:
        return []
    intestazione = celle[0]
    out = []
    for c in celle[1:]:
        if all(set(x) <= set("-: ") for x in c):  # riga separatrice
            continue
        c = c + [""] * (len(intestazione) - len(c))
        riga = dict(zip(intestazione, c[: len(intestazione)]))
        if any(v for v in riga.values()):
            out.append(riga)
    return out


def leggi_sezioni(corpo: str) -> list[dict]:
    """Divide il corpo in sezioni (## e ###). Ogni sezione ha testo e tabelle."""
    sezioni, corrente, blocco_tab = [], None, []

    def chiudi_tabella():
        nonlocal blocco_tab
        if blocco_tab and corrente is not None:
            corrente["tabelle"].append(leggi_tabella(blocco_tab))
            corrente["intestazioni"].append([c.strip() for c in blocco_tab[0].strip().strip("|").split("|")])
        blocco_tab = []

    for riga in corpo.split("\n"):
        m = re.match(r"^(#{2,3})\s+(.*)$", riga)
        if m:
            chiudi_tabella()
            corrente = {"titolo": m.group(2).strip(), "livello": len(m.group(1)), "testo": [], "tabelle": [], "intestazioni": []}
            sezioni.append(corrente)
            continue
        if corrente is None:
            continue
        if riga.strip().startswith("|"):
            blocco_tab.append(riga)
            continue
        chiudi_tabella()
        if riga.strip().startswith("<!--"):
            continue
        corrente["testo"].append(riga.rstrip())
    chiudi_tabella()
    for s in sezioni:
        s["testo"] = "\n".join(s["testo"]).strip()
    return sezioni

# ---------------------------------------------------------------- normalizzazione

NUM = re.compile(r"^\s*([<>]=?)?\s*(-?\d+(?:[.,]\d+)?)\s*$")


def numero(s: str):
    m = NUM.match(s or "")
    if not m:
        return None, None
    return float(m.group(2).replace(",", ".")), (m.group(1) or None)


def parse_data(s: str) -> dt.date | None:
    s = (s or "").strip()
    for fmt, n in (("%Y-%m-%d", 10), ("%Y-%m", 7), ("%Y", 4)):
        try:
            return dt.datetime.strptime(s[:n], fmt).date() if len(s) >= n else None
        except ValueError:
            continue
    return None


def tipo_tabella(intest: list[str]) -> str:
    h = set(intest)
    if {"analita", "valore", "unita", "rif_min", "rif_max"} <= h:
        return "valori"
    if {"data_citata", "analita", "valore"} <= h:
        return "citati"
    if {"esame", "esito"} <= h:
        return "qualitativi"
    if {"controllo", "indicazione_testuale"} <= h:
        return "controlli"
    if "data_somministrazione" in h and "vaccino" in h:
        return "vaccinazioni"
    return "altro"


def normalizza_valore(r: dict, avvisi: list, doc_id: str) -> dict:
    num, qual = numero(r.get("valore", ""))
    rmin, _ = numero(r.get("rif_min", ""))
    rmax, _ = numero(r.get("rif_max", ""))
    flag = (r.get("flag") or "").strip().upper()
    calcolato = False
    if not flag and num is not None and qual is None:
        if rmin is not None and num < rmin:
            flag, calcolato = "L", True
        elif rmax is not None and num > rmax:
            flag, calcolato = "H", True
    if r.get("valore") and num is None:
        avvisi.append(f"{doc_id}: valore non numerico per '{r.get('analita')}': {r.get('valore')!r}")
    return {
        "analita": r.get("analita", "").strip(),
        "valore": r.get("valore", "").strip(),
        "num": num,
        "qualificatore": qual,
        "unita": r.get("unita", "").strip(),
        "rif_min": rmin,
        "rif_max": rmax,
        "rif_testo": r.get("rif_testo", "").strip(),
        "flag": flag,
        "flag_calcolato": calcolato,
        "nome_originale": r.get("nome_originale", "").strip(),
    }


def normalizza_controllo(r: dict, data_doc: dt.date | None, avvisi: list, doc_id: str) -> dict:
    g = (r.get("giorni_da_data_documento") or "").strip()
    gmin = gmax = None
    m = re.match(r"^(\d+)\s*(?:-\s*(\d+))?\s*(\+)?$", g)
    if m:
        gmin = int(m.group(1))
        gmax = int(m.group(2)) if m.group(2) else gmin
    elif g:
        avvisi.append(f"{doc_id}: giorni non interpretabili nel controllo '{r.get('controllo')}': {g!r}")
    prevista = scadenza = None
    if data_doc and gmin is not None:
        prevista = (data_doc + dt.timedelta(days=gmin)).isoformat()
        scadenza = (data_doc + dt.timedelta(days=gmax)).isoformat()
    return {
        "controllo": r.get("controllo", "").strip(),
        "indicazione": r.get("indicazione_testuale", "").strip(),
        "giorni_min": gmin,
        "giorni_max": gmax,
        "data_prevista": prevista,
        "scadenza": scadenza,
        "stato": (r.get("stato") or "").strip(),
        "eseguito_il": (r.get("eseguito_il") or "").strip(),
    }

# ---------------------------------------------------------------- documenti

def leggi_documento(path: Path, avvisi: list) -> dict:
    meta, corpo = leggi_frontmatter(path.read_text(encoding="utf-8"))
    doc_id = meta.get("id") or path.stem
    if meta.get("id") and meta["id"] != path.stem:
        avvisi.append(f"{path.name}: id '{meta['id']}' diverso dal nome del file")
    data_doc = parse_data(str(meta.get("data", "")))
    if data_doc is None:
        avvisi.append(f"{doc_id}: data mancante o non valida")
    sezioni = leggi_sezioni(corpo)
    doc = {
        "id": doc_id,
        "data": data_doc.isoformat() if data_doc else None,
        "tipo": meta.get("tipo", ""),
        "categoria": meta.get("categoria", ""),
        "struttura": meta.get("struttura", ""),
        "provenienza": meta.get("provenienza", ""),
        "verificato": meta.get("verificato") is True,
        "fonte": meta.get("fonte", []),
        "meta": {k: v for k, v in meta.items() if k not in {"id", "data", "tipo", "categoria", "struttura", "provenienza", "verificato", "fonte", "medico"}},
        "sezioni": [],
        "valori": [],
        "qualitativi": [],
        "controlli": [],
        "citati": [],
        "vaccinazioni": [],
        "diagnosi": [],
    }
    for s in sezioni:
        out_sez = {"titolo": s["titolo"], "livello": s["livello"], "testo": s["testo"], "tabelle": []}
        for intest, righe in zip(s["intestazioni"], s["tabelle"]):
            t = tipo_tabella(intest)
            if t == "valori":
                doc["valori"] += [normalizza_valore(r, avvisi, doc_id) for r in righe]
            elif t == "citati":
                doc["citati"] += [{**{k: v.strip() for k, v in r.items()}, "num": numero(r.get("valore", ""))[0]} for r in righe]
            elif t == "qualitativi":
                doc["qualitativi"] += [{"esame": r.get("esame", ""), "esito": r.get("esito", ""), "riferimento": r.get("riferimento", "")} for r in righe]
            elif t == "controlli":
                doc["controlli"] += [normalizza_controllo(r, data_doc, avvisi, doc_id) for r in righe]
            elif t == "vaccinazioni":
                doc["vaccinazioni"] += righe
            else:
                out_sez["tabelle"].append({"colonne": intest, "righe": righe})
        if s["titolo"].lower().startswith("diagnosi") and s["testo"]:
            for riga in s["testo"].split("\n"):
                riga = re.sub(r"^\s*(?:[-*]|\d+\))\s*", "", riga).strip()
                if riga:
                    doc["diagnosi"].append(riga)
        # le sezioni vuote di livello 2 restano: fanno da titolo alle sottosezioni ###
        if s["testo"] or out_sez["tabelle"] or s["livello"] == 2:
            doc["sezioni"].append(out_sez)
    return doc


def leggi_dizionario(path: Path) -> dict:
    if not path.exists():
        return {}
    _, corpo = leggi_frontmatter(path.read_text(encoding="utf-8"))
    righe = [r for r in corpo.split("\n") if r.strip().startswith("|")]
    diz = {}
    for r in leggi_tabella(righe):
        if r.get("analita"):
            diz[r["analita"]] = {"descrizione": r.get("descrizione", ""), "unita": r.get("unita_preferita", ""), "varianti": r.get("varianti", "")}
    return diz


def leggi_quadro(path: Path, avvisi: list) -> dict:
    if not path.exists():
        avvisi.append(f"quadro_attuale.md non trovato in {path}: farmaci e allergie saranno vuoti")
        return {"aggiornato": None, "farmaci_in_uso": [], "farmaci_sospesi": [], "allergie": []}
    meta, corpo = leggi_frontmatter(path.read_text(encoding="utf-8"))
    sez = leggi_sezioni(corpo)

    def tab(prefisso):
        for s in sez:
            if s["titolo"].lower().startswith(prefisso):
                return s["tabelle"][0] if s["tabelle"] else []
        return []

    agg = parse_data(str(meta.get("aggiornato", "")))
    if agg is None:
        avvisi.append("quadro_attuale.md: data 'aggiornato' mancante o non valida")
    elif (dt.date.today() - agg).days > GIORNI_QUADRO_VECCHIO:
        avvisi.append(f"quadro_attuale.md: non aggiornato da più di {GIORNI_QUADRO_VECCHIO} giorni ({agg.isoformat()})")
    return {
        "aggiornato": agg.isoformat() if agg else None,
        "paziente": meta.get("paziente", ""),
        "farmaci_in_uso": tab("farmaci in uso"),
        "farmaci_sospesi": tab("farmaci sospesi"),
        "allergie": tab("allergie"),
    }


def costruisci(cartella: Path, quadro_path: Path) -> tuple[dict, list[str]]:
    avvisi: list[str] = []
    diz = leggi_dizionario(cartella / "dizionario_analiti.md")
    if not diz:
        avvisi.append("dizionario_analiti.md non trovato o vuoto")
    documenti = []
    for p in sorted(cartella.glob("*.md")):
        if p.name == "dizionario_analiti.md":
            continue
        documenti.append(leggi_documento(p, avvisi))
    ids = [d["id"] for d in documenti]
    for i in sorted({x for x in ids if ids.count(x) > 1}):
        avvisi.append(f"id duplicato: {i}")
    for d in documenti:
        if not d["verificato"]:
            avvisi.append(f"{d['id']}: non verificato (verificato: false)")
        for v in d["valori"]:
            if v["analita"] and diz and v["analita"] not in diz:
                avvisi.append(f"{d['id']}: analita '{v['analita']}' assente dal dizionario")
    documenti.sort(key=lambda d: (d["data"] or "", d["id"]))
    dati = {
        "formato": "referti-dati",
        "versione": 1,
        "generato": dt.datetime.now().isoformat(timespec="seconds"),
        "documenti": documenti,
        "dizionario": diz,
        "quadro": leggi_quadro(quadro_path, avvisi),
    }
    return dati, avvisi

# ---------------------------------------------------------------- cifratura

def cifra(dati: dict, passphrase: str) -> dict:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC

    salt, iv = os.urandom(16), os.urandom(12)
    chiave = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=PBKDF2_ITERAZIONI).derive(passphrase.encode("utf-8"))
    testo = json.dumps(dati, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    ct = AESGCM(chiave).encrypt(iv, testo, None)
    b64 = lambda b: base64.b64encode(b).decode("ascii")
    return {
        "formato": "referti-cifrato",
        "versione": 1,
        "kdf": {"nome": "PBKDF2", "hash": "SHA-256", "iterazioni": PBKDF2_ITERAZIONI, "salt": b64(salt)},
        "cifrario": {"nome": "AES-GCM", "iv": b64(iv)},
        "dati": b64(ct),
    }


def chiedi_passphrase() -> str:
    while True:
        p1 = getpass.getpass("Passphrase per cifrare i dati (non viene mostrata): ")
        if len(p1) < 12:
            print("Usa almeno 12 caratteri (meglio una frase di 4-5 parole).")
            continue
        p2 = getpass.getpass("Ripeti la passphrase: ")
        if p1 != p2:
            print("Le due passphrase non coincidono, riprova.")
            continue
        return p1


def main() -> None:
    ap = argparse.ArgumentParser(description="Trascrizioni Markdown -> file di dati cifrato per l'app referti.")
    ap.add_argument("--trascrizioni", type=Path, default=Path("trascrizioni"), help="cartella dei .md (default: trascrizioni)")
    ap.add_argument("--quadro", type=Path, default=Path("quadro_attuale.md"), help="file farmaci/allergie (default: quadro_attuale.md)")
    ap.add_argument("--out", type=Path, default=Path("dati_referti.enc"), help="file cifrato da produrre (default: dati_referti.enc)")
    ap.add_argument("--controlla", action="store_true", help="verifica le trascrizioni senza scrivere nulla")
    args = ap.parse_args()

    if not args.trascrizioni.is_dir():
        sys.exit(f"Cartella trascrizioni non trovata: {args.trascrizioni}")

    dati, avvisi = costruisci(args.trascrizioni, args.quadro)
    n_val = sum(len(d["valori"]) for d in dati["documenti"])
    print(f"Documenti: {len(dati['documenti'])}  |  valori numerici: {n_val}  |  analiti nel dizionario: {len(dati['dizionario'])}")
    if avvisi:
        print(f"\nAvvisi ({len(avvisi)}):")
        for a in avvisi:
            print("  -", a)
    else:
        print("Nessun avviso.")

    if args.controlla:
        return
    try:
        import cryptography  # noqa: F401
    except ImportError:
        sys.exit("\nManca il pacchetto 'cryptography'. Esegui:  python -m pip install cryptography")

    busta = cifra(dati, chiedi_passphrase())
    args.out.write_text(json.dumps(busta), encoding="utf-8")
    print(f"\nScritto {args.out} ({args.out.stat().st_size // 1024} KB). Caricalo nell'app su PC e telefono.")


if __name__ == "__main__":
    main()
