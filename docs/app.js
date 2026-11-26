/* Referti — app locale. Nessuna richiesta di rete con dati: il file cifrato viene
   decifrato solo in memoria, nel browser. */
"use strict";

// =====================================================================
// Utilità
// =====================================================================
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const oggiISO = () => new Date().toISOString().slice(0, 10);
const fmtData = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "—");
const fmtDataBreve = (iso) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : "—");
const giorniTra = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
function sottraiMesi(iso, mesi) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCMonth(d.getUTCMonth() - mesi);
  return d.toISOString().slice(0, 10);
}
const fmtNum = (n) => (n == null ? "" : String(n).replace(".", ","));

const store = {
  get(k, def) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage non disponibile */ } },
};

// IndexedDB: conserva SOLO il file cifrato (mai la passphrase né i dati in chiaro)
const idb = {
  apri() {
    return new Promise((ok, ko) => {
      const r = indexedDB.open("referti", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("file");
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ko(r.error);
    });
  },
  async get(k) {
    try {
      const db = await this.apri();
      return await new Promise((ok, ko) => { const r = db.transaction("file").objectStore("file").get(k); r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
    } catch { return undefined; }
  },
  async set(k, v) {
    try {
      const db = await this.apri();
      await new Promise((ok, ko) => { const t = db.transaction("file", "readwrite"); t.objectStore("file").put(v, k); t.oncomplete = ok; t.onerror = () => ko(t.error); });
    } catch { /* ignora */ }
  },
  async del(k) {
    try {
      const db = await this.apri();
      await new Promise((ok) => { const t = db.transaction("file", "readwrite"); t.objectStore("file").delete(k); t.oncomplete = ok; t.onerror = ok; });
    } catch { /* ignora */ }
  },
};

// =====================================================================
// Decifratura (WebCrypto: PBKDF2-SHA256 + AES-256-GCM)
// =====================================================================
const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function decifra(busta, passphrase) {
  if (!busta || busta.formato !== "referti-cifrato") throw new Error("Il file non è un file dati dell'app.");
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  const chiave = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: b64(busta.kdf.salt), iterations: busta.kdf.iterazioni },
    base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  let chiaro;
  try {
    chiaro = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(busta.cifrario.iv) }, chiave, b64(busta.dati));
  } catch {
    throw new Error("Passphrase errata o file danneggiato.");
  }
  return JSON.parse(new TextDecoder().decode(chiaro));
}

// =====================================================================
// Etichette e raggruppamento analiti
// =====================================================================
const TIPI = {
  esame: "Esami",
  visita: "Visite",
  dimissione: "Ricoveri / dimissioni",
  pronto_soccorso: "Pronto soccorso",
  vaccinazione: "Vaccinazioni",
};
const TIPO_SING = { esame: "Esame", visita: "Visita", dimissione: "Dimissione", pronto_soccorso: "Pronto soccorso", vaccinazione: "Vaccinazione" };
const GRUPPI = [
  ["Emocromo", ["leucociti", "eritrociti", "emoglobina", "ematocrito", "mcv", "mch", "mchc", "rdw_sd", "rdw_cv", "piastrine", "neutrofili", "neutrofili_perc", "linfociti", "linfociti_perc", "monociti", "monociti_perc", "eosinofili", "eosinofili_perc", "basofili", "basofili_perc"]],
  ["Infiammazione e immunologia", ["pcr", "ves", "fattore_reumatoide", "anti_ccp"]],
  ["Funzione renale e acido urico", ["creatinina", "egfr", "urea", "acido_urico", "albumina_urinaria"]],
  ["Fegato e pancreas", ["ast", "alt", "ggt", "alp", "ldh", "bilirubina_totale", "bilirubina_coniugata", "elastasi_fecale"]],
  ["Metabolismo e lipidi", ["glucosio", "insulina", "colesterolo_totale", "colesterolo_hdl", "trigliceridi"]],
  ["Elettroliti e minerali", ["sodio", "potassio", "cloro", "calcio", "magnesio", "pth"]],
  ["Ferro", ["ferro", "ferritina"]],
  ["Proteine ed elettroforesi", ["proteine_totali", "ef_albumina", "ef_alfa1_globuline", "ef_alfa2_globuline", "ef_beta1_globuline", "ef_beta2_globuline", "ef_gamma_globuline", "ef_rapporto_ag"]],
  ["Coagulazione", ["pt_inr", "pt_ratio", "aptt_tempo", "aptt_ratio"]],
  ["Marcatori", ["cea", "ca19_9", "afp"]],
  ["Sierologia", ["anti_hbs"]],
  ["Feci", ["calprotectina_fecale"]],
  ["Parametri vitali", ["pa_sistolica", "pa_diastolica", "frequenza_cardiaca", "temperatura", "saturazione_o2", "gcs"]],
  ["Emogas", ["po2_venosa"]],
];
function gruppoDi(id) {
  if (id.startsWith("urine_")) return "Urine";
  for (const [g, ids] of GRUPPI) if (ids.includes(id)) return g;
  return "Altri";
}
const ORDINE_GRUPPI = [...GRUPPI.map((g) => g[0]), "Urine", "Altri"];
function ordineAnalita(id) {
  for (const [, ids] of GRUPPI) { const i = ids.indexOf(id); if (i >= 0) return i; }
  return 999;
}

// =====================================================================
// Stato
// =====================================================================
let DATI = null;          // dati decifrati (solo in memoria)
let VALORI = [];          // valori piatti con riferimento al documento
let bustaCorrente = null; // file cifrato caricato
const selezionePDF = new Set();
const FILTRO_DEFAULT = { periodo: "tutto", da: "", a: "", valori: "tutti", tipi: Object.keys(TIPI), analitiModo: "tutti", analiti: [] };
let filtro = { ...FILTRO_DEFAULT, ...store.get("filtro", {}) };
let optGrafici = { liscia: true, tendenza: true, ...store.get("grafici", {}) };

const nomeAnalita = (id) => DATI?.dizionario?.[id]?.descrizione || id;
const etichettaConUnita = (id, u) => { const n = nomeAnalita(id); return !u || n.includes(`(${u})`) ? n : `${n} (${u})`; };
const titoloDoc = (d) => {
  const slug = d.id.replace(/^\d{4}(-\d{2}-\d{2})?_[a-z_]+?_/, "").replace(/^(esame|visita|dimissione|vaccinazione|pronto-soccorso)_/, "");
  const t = slug.replace(/-/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const eLab = (d) => d.tipo === "esame" && (d.valori.length > 0 || ["ematochimici", "feci"].includes(d.categoria));

function preparaDati(dati) {
  DATI = dati;
  VALORI = [];
  for (const d of dati.documenti) for (const v of d.valori) VALORI.push({ ...v, data: d.data, doc: d.id, tipoDoc: d.tipo });
  VALORI.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : 0));
}

// =====================================================================
// Filtri
// =====================================================================
function intervallo() {
  const oggi = oggiISO();
  if (filtro.periodo === "12m") return [sottraiMesi(oggi, 12), oggi];
  if (filtro.periodo === "24m") return [sottraiMesi(oggi, 24), oggi];
  if (filtro.periodo === "custom") return [filtro.da || "0000-01-01", filtro.a || "9999-12-31"];
  return ["0000-01-01", "9999-12-31"];
}
const nelPeriodo = (iso) => { const [da, a] = intervallo(); return iso && iso >= da && iso <= a; };
const analitaAmmesso = (id) => filtro.analitiModo === "tutti" || filtro.analiti.includes(id);
const fuori = (v) => v.flag === "H" || v.flag === "L";

function valoriDoc(d) {
  return d.valori.filter((v) => analitaAmmesso(v.analita) && (filtro.valori === "tutti" || fuori(v)));
}
function documentiFiltrati() {
  return DATI.documenti.filter((d) => {
    if (!nelPeriodo(d.data) || !filtro.tipi.includes(d.tipo)) return false;
    if (eLab(d)) {
      const vs = valoriDoc(d);
      if (filtro.valori === "fuori" || filtro.analitiModo === "scelti") return vs.length > 0;
    }
    return true;
  }).sort((a, b) => (a.data < b.data ? 1 : -1));
}
function serieFiltrate() {
  // { analita: [valori nel periodo] } ; con "solo fuori range" tiene gli analiti con almeno un valore fuori, ma con tutti i punti
  const per = {};
  for (const v of VALORI) {
    if (!nelPeriodo(v.data) || !filtro.tipi.includes(v.tipoDoc) || !analitaAmmesso(v.analita) || v.num == null) continue;
    (per[v.analita] ||= []).push(v);
  }
  if (filtro.valori === "fuori") for (const k of Object.keys(per)) if (!per[k].some(fuori)) delete per[k];
  return per;
}
function descriviFiltro() {
  const p = { "12m": "ultimi 12 mesi", "24m": "ultimi 24 mesi", tutto: "tutta la storia", custom: `dal ${fmtData(filtro.da) || "inizio"} al ${filtro.a ? fmtData(filtro.a) : "oggi"}` }[filtro.periodo];
  const v = filtro.valori === "fuori" ? "solo valori fuori range" : "tutti i valori";
  const t = filtro.tipi.length === Object.keys(TIPI).length ? "tutti i tipi di documento" : filtro.tipi.map((x) => TIPI[x].toLowerCase()).join(", ");
  const a = filtro.analitiModo === "tutti" ? "tutti gli analiti" : `${filtro.analiti.length} analiti scelti`;
  return `Periodo: ${p} · ${v} · ${t} · ${a}`;
}

// =====================================================================
// UI filtri
// =====================================================================
function salvaFiltro() { store.set("filtro", filtro); }
function aggiornaUIFiltri() {
  $$("#opz-periodo button").forEach((b) => b.classList.toggle("sel", b.dataset.periodo === filtro.periodo));
  $("#riga-date").hidden = filtro.periodo !== "custom";
  $("#f-da").value = filtro.da; $("#f-a").value = filtro.a;
  $$("#opz-valori button").forEach((b) => b.classList.toggle("sel", b.dataset.valori === filtro.valori));
  $$("#opz-tipi input").forEach((c) => (c.checked = filtro.tipi.includes(c.value)));
  $$("#opz-analiti-modo button").forEach((b) => b.classList.toggle("sel", b.dataset.analiti === filtro.analitiModo));
  $("#scelta-analiti").hidden = filtro.analitiModo !== "scelti";
  $$("#scelta-analiti input[data-analita]").forEach((c) => (c.checked = filtro.analiti.includes(c.dataset.analita)));
  $("#riassunto-filtri").textContent = descriviFiltro();
}
function costruisciUIFiltri() {
  $("#opz-tipi").innerHTML = Object.entries(TIPI).map(([k, l]) => `<label class="check"><input type="checkbox" value="${k}"> ${esc(l)}</label>`).join("");
  const presenti = [...new Set(VALORI.map((v) => v.analita))];
  const perGruppo = {};
  for (const id of presenti) (perGruppo[gruppoDi(id)] ||= []).push(id);
  $("#scelta-analiti").innerHTML = ORDINE_GRUPPI.filter((g) => perGruppo[g]).map((g) => `
    <h4><span>${esc(g)}</span><button class="link" data-gruppo="${esc(g)}">tutti</button></h4>
    ${perGruppo[g].sort((a, b) => ordineAnalita(a) - ordineAnalita(b)).map((id) => `<label class="check"><input type="checkbox" data-analita="${esc(id)}"> ${esc(nomeAnalita(id))}</label>`).join("")}
  `).join("");
  aggiornaPreset();
}
function aggiornaPreset() {
  const p = store.get("preset", {});
  $("#sel-preset").innerHTML = `<option value="">— scegli per applicare —</option>` + Object.keys(p).sort().map((n) => `<option>${esc(n)}</option>`).join("");
}
function applicaFiltri() { salvaFiltro(); aggiornaUIFiltri(); renderVista(); }

function collegaFiltri() {
  $("#btn-filtri").addEventListener("click", () => {
    const c = $("#filtri-corpo"); c.hidden = !c.hidden; $("#btn-filtri").setAttribute("aria-expanded", String(!c.hidden));
  });
  $("#opz-periodo").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; filtro.periodo = b.dataset.periodo; applicaFiltri(); });
  $("#f-da").addEventListener("change", (e) => { filtro.da = e.target.value; applicaFiltri(); });
  $("#f-a").addEventListener("change", (e) => { filtro.a = e.target.value; applicaFiltri(); });
  $("#opz-valori").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; filtro.valori = b.dataset.valori; applicaFiltri(); });
  $("#opz-tipi").addEventListener("change", () => { filtro.tipi = $$("#opz-tipi input:checked").map((c) => c.value); applicaFiltri(); });
  $("#opz-analiti-modo").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b) return; filtro.analitiModo = b.dataset.analiti; applicaFiltri(); });
  $("#scelta-analiti").addEventListener("change", () => { filtro.analiti = $$("#scelta-analiti input[data-analita]:checked").map((c) => c.dataset.analita); applicaFiltri(); });
  $("#scelta-analiti").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-gruppo]"); if (!b) return;
    e.preventDefault();
    const ids = $$("input[data-analita]", b.closest("h4").parentElement).filter((c) => gruppoDi(c.dataset.analita) === b.dataset.gruppo).map((c) => c.dataset.analita);
    const tutti = ids.every((id) => filtro.analiti.includes(id));
    filtro.analiti = tutti ? filtro.analiti.filter((x) => !ids.includes(x)) : [...new Set([...filtro.analiti, ...ids])];
    applicaFiltri();
  });
  const esitoPreset = (t) => { $("#esito-preset").textContent = t; setTimeout(() => { if ($("#esito-preset").textContent === t) $("#esito-preset").textContent = ""; }, 4000); };
  $("#btn-preset-salva").addEventListener("click", () => {
    const nome = $("#nome-preset").value.trim();
    if (!nome) { esitoPreset("Scrivi un nome prima di salvare."); $("#nome-preset").focus(); return; }
    const p = store.get("preset", {}); p[nome] = { ...filtro }; store.set("preset", p);
    if (!store.get("preset", {})[nome]) { esitoPreset("Non riesco a salvare in questo browser (memoria locale non disponibile)."); return; }
    aggiornaPreset(); $("#sel-preset").value = nome; $("#nome-preset").value = "";
    esitoPreset(`Salvato "${nome}".`);
  });
  $("#nome-preset").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#btn-preset-salva").click(); });
  $("#sel-preset").addEventListener("change", () => {
    const n = $("#sel-preset").value; const p = store.get("preset", {});
    if (n && p[n]) { filtro = { ...FILTRO_DEFAULT, ...p[n] }; applicaFiltri(); $("#sel-preset").value = n; esitoPreset(`Applicato "${n}".`); }
  });
  $("#btn-preset-elimina").addEventListener("click", () => {
    const n = $("#sel-preset").value; if (!n) return;
    const p = store.get("preset", {}); delete p[n]; store.set("preset", p); aggiornaPreset(); esitoPreset(`Eliminato "${n}".`);
  });
}

// =====================================================================
// Rendering: blocchi riutilizzabili (schermo e stampa)
// =====================================================================
function tabellaValori(valori, conDoc = false) {
  if (!valori.length) return "";
  return `<div class="tab-scroll"><table class="tab"><thead><tr>${conDoc ? "<th>Data</th>" : ""}<th>Analita</th><th>Valore</th><th>Unità</th><th>Riferimento</th><th></th></tr></thead><tbody>
    ${valori.map((v) => `<tr class="${fuori(v) ? "fuori-" + v.flag : ""}">${conDoc ? `<td class="num">${fmtData(v.data)}</td>` : ""}
      <td>${esc(nomeAnalita(v.analita))}<br><span class="nota">${esc(v.nome_originale)}</span></td>
      <td class="num">${esc(fmtNum(v.valore)) || "—"}</td><td>${esc(v.unita)}</td><td class="num">${esc(rifTesto(v))}</td>
      <td>${fuori(v) ? `<span class="badge ${v.flag === "H" ? "alto" : "basso"}">${v.flag === "H" ? "alto" : "basso"}${v.flag_calcolato ? "*" : ""}</span>` : ""}</td></tr>`).join("")}
  </tbody></table></div>`;
}
function rifTesto(v, punto = false) {
  const f = punto ? (n) => String(n) : fmtNum;
  if (v.rif_min != null && v.rif_max != null) return `${f(v.rif_min)} – ${f(v.rif_max)}`;
  if (v.rif_max != null) return `< ${f(v.rif_max)}`;
  if (v.rif_min != null) return `> ${f(v.rif_min)}`;
  return v.rif_testo || "";
}
function tabellaGenerica(colonne, righe) {
  return `<div class="tab-scroll"><table class="tab"><thead><tr>${colonne.map((c) => `<th>${esc(c.replace(/_/g, " "))}</th>`).join("")}</tr></thead><tbody>
    ${righe.map((r) => `<tr>${colonne.map((c) => `<td>${esc(r[c] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
function blocchiStrutturati(d, valoriMostrati) {
  let h = "";
  if (valoriMostrati.length) h += `<h3>Valori${filtro.valori === "fuori" ? " fuori range" : ""}</h3>` + tabellaValori(valoriMostrati);
  if (d.qualitativi.length) h += `<h3>Risultati qualitativi</h3>` + tabellaGenerica(["esame", "esito", "riferimento"], d.qualitativi);
  if (d.vaccinazioni.length) h += `<h3>Vaccinazioni</h3>` + tabellaGenerica(Object.keys(d.vaccinazioni[0]), d.vaccinazioni);
  if (d.controlli.length) h += `<h3>Controlli indicati</h3>` + tabellaGenerica(["controllo", "indicazione", "data_prevista"], d.controlli.map((c) => ({ ...c, data_prevista: c.data_prevista ? fmtData(c.data_prevista) : "" })));
  if (d.citati.length) h += `<h3>Valori citati (fonte secondaria, non nei grafici)</h3>` + tabellaGenerica(["data_citata", "analita", "valore", "unita", "nome_originale"], d.citati);
  return h;
}
const TITOLI_STRUTTURATI = /^(valori|risultati qualitativi|vaccinazioni|controlli indicati|valori citati|parametri)/i;
function sezioniTesto(d, soloChiave = false) {
  const chiave = /^(diagnosi|esito|conclusioni|referto|terapia|esame|motivo|notizie cliniche|interventi)/i;
  const s = d.sezioni;
  let h = "";
  s.forEach((sez, i) => {
    if (TITOLI_STRUTTURATI.test(sez.titolo)) return;
    const haFigli = sez.livello === 2 && s[i + 1] && s[i + 1].livello === 3;
    if (!sez.testo && !sez.tabelle.length && !haFigli) return;
    if (soloChiave && sez.livello === 2 && !haFigli && !chiave.test(sez.titolo)) return;
    if (soloChiave && sez.livello === 3 && !chiave.test(sez.titolo)) return;
    h += `<${sez.livello === 2 ? "h3" : "h4"}>${esc(sez.titolo)}</${sez.livello === 2 ? "h3" : "h4"}>`;
    if (sez.testo) h += `<p>${esc(sez.testo.replace(/\*\*/g, ""))}</p>`;
    for (const t of sez.tabelle) h += tabellaGenerica(t.colonne, t.righe);
  });
  return h;
}

// =====================================================================
// Vista: Documenti
// =====================================================================
function renderDocumenti() {
  const docs = documentiFiltrati();
  const el = $("#vista-documenti");
  if (!docs.length) { el.innerHTML = `<p class="vuoto">Nessun documento con i filtri attuali.</p>`; return; }
  el.innerHTML = `
    <div class="azioni-lista">
      <span class="info">${docs.length} documenti · selezionati per PDF: <strong id="n-sel">${selezionePDF.size}</strong></span>
      ${(filtro.valori === "fuori" || filtro.analitiModo === "scelti") && docs.some((d) => !eLab(d)) ? `<p class="nota" style="flex-basis:100%">"Solo fuori range" e la scelta degli analiti agiscono sugli esami di laboratorio. Visite, ricoveri, PS, imaging e vaccinazioni si includono o escludono con "Documenti".</p>` : ""}
      <button class="piccolo" id="btn-sel-nessuno">Deseleziona tutti</button>
    </div>
    ${docs.map((d) => {
      const vs = valoriDoc(d);
      const nf = d.valori.filter(fuori).length;
      const sotto = eLab(d)
        ? `${d.valori.length} valori${nf ? ` · <span class="badge alto">${nf} fuori range</span>` : ""}${d.qualitativi.length ? ` · ${d.qualitativi.length} qualitativi` : ""}`
        : esc(d.diagnosi[0] || d.struttura || "");
      return `<details class="scheda-doc" data-id="${esc(d.id)}">
        <summary>
          <span class="doc-data">${fmtData(d.data)}</span>
          <span class="doc-titolo"><span class="tipo-esame">${esc(TIPO_SING[d.tipo] || d.tipo)}</span> · ${esc(titoloDoc(d))}${d.verificato ? "" : ` <span class="badge avviso">non verificato</span>`}</span>
          <label class="sel-pdf" title="Includi nel PDF"><input type="checkbox" data-sel="${esc(d.id)}" ${selezionePDF.has(d.id) ? "checked" : ""}> PDF</label>
          <span class="doc-sotto">${sotto}</span>
        </summary>
        <div class="doc-corpo">
          <p class="nota">${esc(d.struttura)}${d.provenienza ? " · " + esc(d.provenienza) : ""}<br>Fonte: ${esc((d.fonte || []).join(", "))}</p>
          ${blocchiStrutturati(d, vs)}
          ${sezioniTesto(d)}
        </div>
      </details>`;
    }).join("")}`;
  el.onclick = (e) => {
    if (e.target.matches("input[data-sel]")) {
      e.stopPropagation();
      const id = e.target.dataset.sel;
      e.target.checked ? selezionePDF.add(id) : selezionePDF.delete(id);
      $("#n-sel").textContent = selezionePDF.size;
    } else if (e.target.closest(".sel-pdf")) {
      e.stopPropagation();
    } else if (e.target.id === "btn-sel-nessuno") {
      selezionePDF.clear(); renderDocumenti();
    }
  };
}

// =====================================================================
// Grafici SVG
// =====================================================================
// Curva monotona (Fritsch–Carlson): passa per tutti i punti senza superarli,
// quindi non inventa massimi o minimi che non sono nei dati.
function pathMonotono(pt) {
  const n = pt.length;
  if (n < 2) return "";
  if (n === 2) return `M${pt[0][0].toFixed(1)},${pt[0][1].toFixed(1)}L${pt[1][0].toFixed(1)},${pt[1][1].toFixed(1)}`;
  const dx = [], sec = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pt[i + 1][0] - pt[i][0]);
    sec.push(dx[i] > 0 ? (pt[i + 1][1] - pt[i][1]) / dx[i] : 0);
  }
  const m = [sec[0]];
  for (let i = 1; i < n - 1; i++) m.push(sec[i - 1] * sec[i] <= 0 || dx[i - 1] === 0 || dx[i] === 0 ? 0 : (sec[i - 1] + sec[i]) / 2);
  m.push(sec[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (sec[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / sec[i], b = m[i + 1] / sec[i], q = a * a + b * b;
    if (q > 9) { const t = 3 / Math.sqrt(q); m[i] = t * a * sec[i]; m[i + 1] = t * b * sec[i]; }
  }
  let d = `M${pt[0][0].toFixed(1)},${pt[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = pt[i], [x1, y1] = pt[i + 1];
    if (dx[i] === 0) { d += `L${x1.toFixed(1)},${y1.toFixed(1)}`; continue; }
    const h = dx[i] / 3;
    d += `C${(x0 + h).toFixed(1)},${(y0 + m[i] * h).toFixed(1)} ${(x1 - h).toFixed(1)},${(y1 - m[i + 1] * h).toFixed(1)} ${x1.toFixed(1)},${y1.toFixed(1)}`;
  }
  return d;
}
// Retta di tendenza ai minimi quadrati sul tempo. Esclude i valori con < o >
// (non sono misure esatte). Richiede almeno 3 misure in almeno 2 date diverse.
function tendenzaLineare(punti) {
  const p = punti.filter((x) => x.num != null && !x.qualificatore);
  const ts = p.map((x) => Date.parse(x.data) / 86400000);
  if (p.length < 3 || new Set(ts).size < 2) return null;
  const n = p.length, mt = ts.reduce((a, b) => a + b, 0) / n, my = p.reduce((a, x) => a + x.num, 0) / n;
  let sxy = 0, sxx = 0;
  p.forEach((x, i) => { sxy += (ts[i] - mt) * (x.num - my); sxx += (ts[i] - mt) ** 2; });
  const k = sxy / sxx; // unità al giorno
  return { n, perAnno: k * 365.25, y: (t) => my + k * (t / 86400000 - mt), t0: Math.min(...ts) * 86400000, t1: Math.max(...ts) * 86400000 };
}
function fmtTendenza(tr, unita) {
  if (!tr) return "";
  const v = tr.perAnno, a = Math.abs(v);
  const r = a === 0 ? "0" : a >= 100 ? Math.round(v).toString() : Number(v.toPrecision(2)).toString();
  return `tendenza ${v > 0 ? "+" : ""}${fmtNum(r)} ${unita && unita !== "(senza unità)" ? unita + " " : ""}/anno (${tr.n} misure)`;
}

function grafico(punti, opz = {}) {
  const W = opz.w || Math.max(320, Math.min(640, window.innerWidth - 56)), H = opz.h || Math.round(W * 0.34), ml = 44, mr = 12, mt = 10, mb = 26;
  const xs = punti.map((p) => Date.parse(p.data));
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 30 * 86400000; x1 += 30 * 86400000; }
  const ult = punti[punti.length - 1];
  const rmin = ult.rif_min, rmax = ult.rif_max;
  const tr = optGrafici.tendenza ? tendenzaLineare(punti) : null;
  const ys = punti.map((p) => p.num).concat([rmin, rmax].filter((v) => v != null)).concat(tr ? [tr.y(tr.t0), tr.y(tr.t1)] : []);
  let y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (y0 === y1) { y0 -= Math.abs(y0) * 0.1 || 1; y1 += Math.abs(y1) * 0.1 || 1; }
  const pad = (y1 - y0) * 0.12; y0 -= pad; y1 += pad;
  if (y0 < 0 && Math.min(...punti.map((p) => p.num)) >= 0) y0 = Math.max(y0, 0 - pad * 0.3);
  const X = (t) => ml + ((t - x0) / (x1 - x0)) * (W - ml - mr);
  const Y = (v) => mt + (1 - (v - y0) / (y1 - y0)) * (H - mt - mb);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(opz.titolo || "")}">`;
  if (rmin != null || rmax != null) {
    const top = Y(rmax != null ? rmax : y1), bot = Y(rmin != null ? rmin : y0);
    s += `<rect class="banda" x="${ml}" y="${Math.min(top, bot)}" width="${W - ml - mr}" height="${Math.abs(bot - top)}"/>`;
    if (rmin != null) s += `<line class="limite" x1="${ml}" x2="${W - mr}" y1="${Y(rmin)}" y2="${Y(rmin)}"/>`;
    if (rmax != null) s += `<line class="limite" x1="${ml}" x2="${W - mr}" y1="${Y(rmax)}" y2="${Y(rmax)}"/>`;
  }
  // assi e tacche
  s += `<line class="asse" x1="${ml}" x2="${W - mr}" y1="${H - mb}" y2="${H - mb}"/>`;
  for (let i = 0; i <= 3; i++) {
    const v = y0 + ((y1 - y0) * i) / 3;
    const r = Math.abs(y1 - y0) < 2 ? v.toFixed(2) : Math.abs(y1 - y0) < 20 ? v.toFixed(1) : Math.round(v);
    s += `<text class="etic" x="${ml - 6}" y="${Y(v) + 4}" text-anchor="end">${fmtNum(r)}</text>`;
  }
  const anni = new Set();
  const d0 = new Date(x0), d1 = new Date(x1);
  for (let y = d0.getUTCFullYear(); y <= d1.getUTCFullYear() + 1; y++) {
    const t = Date.UTC(y, 0, 1);
    if (t >= x0 && t <= x1) anni.add(t);
  }
  const usaAnni = anni.size >= 1 && (x1 - x0) > 300 * 86400000;
  if (!usaAnni) anni.clear();
  const etichetteX = usaAnni
    ? [...anni].map((t) => [t, String(new Date(t).getUTCFullYear())])
    : [[x0, fmtDataBreve(new Date(x0).toISOString().slice(0, 10))], [x1, fmtDataBreve(new Date(x1).toISOString().slice(0, 10))]];
  etichetteX.forEach(([t, l], i) => {
    const ancora = etichetteX.length === 2 && !anni.size ? (i === 0 ? "start" : "end") : "middle";
    const x = ancora === "start" ? Math.max(X(t), ml) : ancora === "end" ? Math.min(X(t), W - mr) : X(t);
    s += `<text class="etic" x="${x}" y="${H - 8}" text-anchor="${ancora}">${l}</text>`;
  });
  if (tr) s += `<line class="trend" x1="${X(tr.t0).toFixed(1)}" y1="${Y(tr.y(tr.t0)).toFixed(1)}" x2="${X(tr.t1).toFixed(1)}" y2="${Y(tr.y(tr.t1)).toFixed(1)}"><title>${esc(fmtTendenza(tr, ult.unita))}</title></line>`;
  if (punti.length > 1) {
    const xy = punti.map((p) => [X(Date.parse(p.data)), Y(p.num)]);
    s += optGrafici.liscia
      ? `<path class="linea" d="${pathMonotono(xy)}"/>`
      : `<polyline class="linea" points="${xy.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")}"/>`;
  }
  for (const p of punti) {
    const cls = `punto ${fuori(p) ? p.flag : ""} ${p.qualificatore ? "qual" : ""}`;
    s += `<circle class="${cls}" cx="${X(Date.parse(p.data)).toFixed(1)}" cy="${Y(p.num).toFixed(1)}" r="${fuori(p) ? 5 : 4}"><title>${fmtData(p.data)}: ${esc(p.valore)} ${esc(p.unita)}${fuori(p) ? (p.flag === "H" ? " (alto)" : " (basso)") : ""}</title></circle>`;
  }
  return s + "</svg>";
}
function graficiPerAnalita(serie) {
  // separa per unità di misura: mai mescolare unità diverse nello stesso grafico
  const out = [];
  for (const [id, vs] of Object.entries(serie)) {
    const perUnita = {};
    for (const v of vs) (perUnita[v.unita || "(senza unità)"] ||= []).push(v);
    const unita = Object.keys(perUnita);
    for (const u of unita) out.push({ id, unita: u, punti: perUnita[u], avvisoUnita: unita.length > 1 ? unita : null });
  }
  out.sort((a, b) => ORDINE_GRUPPI.indexOf(gruppoDi(a.id)) - ORDINE_GRUPPI.indexOf(gruppoDi(b.id)) || ordineAnalita(a.id) - ordineAnalita(b.id) || a.id.localeCompare(b.id));
  return out;
}
function rangeVariabile(punti) {
  const k = new Set(punti.map((p) => `${p.rif_min}|${p.rif_max}`));
  return k.size > 1;
}

// =====================================================================
// Vista: Andamenti
// =====================================================================
function renderAndamenti() {
  const el = $("#vista-andamenti");
  const graf = graficiPerAnalita(serieFiltrate());
  if (!graf.length) { el.innerHTML = `<p class="vuoto">Nessun valore con i filtri attuali.</p>`; return; }
  let h = `<div class="opz-grafici">
      <label class="check"><input type="checkbox" id="chk-liscia" ${optGrafici.liscia ? "checked" : ""}> Linea continua</label>
      <label class="check"><input type="checkbox" id="chk-tendenza" ${optGrafici.tendenza ? "checked" : ""}> Retta di tendenza</label>
    </div>
    ${optGrafici.tendenza ? `<p class="nota">Retta di tendenza: regressione lineare sui valori del periodo filtrato (almeno 3 misure, esclusi i valori con &lt; o &gt;). È una descrizione dei punti, non una previsione né una valutazione clinica.</p>` : ""}`;
  h += filtro.valori === "fuori" ? `<p class="info">Sono mostrati gli analiti con almeno un valore fuori range nel periodo, con tutti i loro punti.</p>` : "";
  let gruppo = null;
  for (const g of graf) {
    const gr = gruppoDi(g.id);
    if (gr !== gruppo) { if (gruppo) h += `</div>`; h += `<div class="gruppo-analiti"><h2>${esc(gr)}</h2>`; gruppo = gr; }
    const ult = g.punti[g.punti.length - 1];
    h += `<div class="grafico-box">
      <div class="grafico-testa"><span class="nome">${esc(etichettaConUnita(g.id, g.unita))}</span>
        <span class="ultimo">${optGrafici.tendenza && tendenzaLineare(g.punti) ? `<span class="tend-testo">${esc(fmtTendenza(tendenzaLineare(g.punti), g.unita))}</span> · ` : ""}ultimo: <strong>${esc(fmtNum(ult.valore))}</strong> il ${fmtData(ult.data)} ${fuori(ult) ? `<span class="badge ${ult.flag === "H" ? "alto" : "basso"}">${ult.flag === "H" ? "alto" : "basso"}</span>` : ""} · rif. ${esc(rifTesto(ult)) || "—"}</span></div>
      ${g.avvisoUnita ? `<div class="avviso-box">Unità diverse per questo analita (${g.avvisoUnita.map(esc).join(", ")}): mostrate in grafici separati.</div>` : ""}
      ${rangeVariabile(g.punti) ? `<p class="nota">Il range di riferimento è cambiato nel tempo: la banda mostra quello dell'ultimo referto.</p>` : ""}
      ${grafico(g.punti, { titolo: nomeAnalita(g.id) })}
      <details><summary>Valori (${g.punti.length})</summary>${tabellaValori([...g.punti].reverse(), true)}</details>
    </div>`;
  }
  el.innerHTML = h + "</div>";
  const salva = () => { optGrafici = { liscia: $("#chk-liscia").checked, tendenza: $("#chk-tendenza").checked }; store.set("grafici", optGrafici); renderAndamenti(); };
  $("#chk-liscia").onchange = salva;
  $("#chk-tendenza").onchange = salva;
}

// =====================================================================
// Promemoria (calcolato dai dati, indipendente dai filtri)
// =====================================================================
function calcolaPromemoria() {
  const oggi = oggiISO();
  const perAnalita = {};
  for (const v of VALORI) if (v.num != null) (perAnalita[`${v.analita}|${v.unita}`] ||= []).push(v);
  const fuoriUltimo = [], tendenze = [];
  for (const vs of Object.values(perAnalita)) {
    const ult = vs[vs.length - 1];
    if (fuori(ult)) {
      let n = 0;
      for (let i = vs.length - 1; i >= 0 && fuori(vs[i]) && vs[i].flag === ult.flag; i--) n++;
      fuoriUltimo.push({ v: ult, consecutivi: n, totale: vs.length });
    }
    if (vs.length >= 3) {
      const [a, b, c] = vs.slice(-3);
      if (!a.qualificatore && !b.qualificatore && !c.qualificatore) {
        const su = a.num < b.num && b.num < c.num, giu = a.num > b.num && b.num > c.num;
        const ampiezza = c.rif_min != null && c.rif_max != null ? c.rif_max - c.rif_min : null;
        const delta = ampiezza ? Math.abs(c.num - a.num) / ampiezza : Math.abs(c.num - a.num) / (Math.abs(a.num) || 1);
        if ((su || giu) && delta >= 0.15) tendenze.push({ v: c, verso: su ? "in aumento" : "in diminuzione", punti: [a, b, c] });
      }
    }
  }
  fuoriUltimo.sort((a, b) => b.v.data.localeCompare(a.v.data));
  tendenze.sort((a, b) => b.v.data.localeCompare(a.v.data));
  const controlli = [];
  for (const d of DATI.documenti) for (const c of d.controlli) {
    let stato = "senza data";
    if (c.eseguito_il || /eseguit|fatto/i.test(c.stato)) stato = "eseguito";
    else if (c.scadenza && c.scadenza < oggi) stato = "data superata";
    else if (c.data_prevista && giorniTra(oggi, c.data_prevista) <= 30) stato = "a breve";
    else if (c.data_prevista) stato = "previsto";
    const riferimento = c.scadenza || d.data || "";
    const vecchio = stato !== "a breve" && stato !== "previsto" && riferimento && giorniTra(riferimento, oggi) > 365;
    controlli.push({ ...c, doc: d, statoCalc: stato, vecchio });
  }
  const ordStato = { "a breve": 0, "data superata": 1, previsto: 2, "senza data": 3, eseguito: 4 };
  controlli.sort((a, b) => ordStato[a.statoCalc] - ordStato[b.statoCalc] || (b.doc.data || "").localeCompare(a.doc.data || ""));
  const avvisi = [];
  const q = DATI.quadro || {};
  if (!q.aggiornato) avvisi.push("Il quadro farmaci/allergie non ha una data di aggiornamento.");
  else if (giorniTra(q.aggiornato, oggi) > 90) avvisi.push(`Il quadro farmaci/allergie non viene aggiornato dal ${fmtData(q.aggiornato)} (più di 3 mesi).`);
  const nonVer = DATI.documenti.filter((d) => !d.verificato);
  if (nonVer.length) avvisi.push(`${nonVer.length} documenti non ancora verificati.`);
  return { fuoriUltimo, tendenze, controlli, avvisi };
}
function listaControlli(cs) {
  if (!cs.length) return `<p class="vuoto">Nessuno.</p>`;
  const cls = { "data superata": "avviso", "a breve": "alto", eseguito: "ok" };
  return `<ul class="lista-semplice">${cs.map((c) => `<li><strong>${esc(c.controllo)}</strong> <span class="badge ${cls[c.statoCalc] || ""}">${esc(c.statoCalc)}</span>
    <div class="meta">${esc(c.indicazione)}${c.data_prevista ? ` · prevista ${fmtData(c.data_prevista)}${c.scadenza !== c.data_prevista ? `–${fmtData(c.scadenza)}` : ""}` : ""} · da: ${esc(TIPO_SING[c.doc.tipo])} del ${fmtData(c.doc.data)} (${esc(titoloDoc(c.doc))})</div></li>`).join("")}</ul>`;
}
function renderPromemoria() {
  const p = calcolaPromemoria();
  const el = $("#vista-promemoria");
  const li = (x) => `<li>${x}</li>`;
  el.innerHTML = `
    <p class="info">Calcolato su tutti i dati, indipendentemente dai filtri. Nessuna interpretazione clinica: solo confronti con i range dei referti e date indicate nei documenti.</p>
    ${p.avvisi.map((a) => `<div class="avviso-box">${esc(a)}</div>`).join("")}
    <h2>Fuori range all'ultima misura</h2>
    ${p.fuoriUltimo.length ? `<ul class="lista-semplice">${p.fuoriUltimo.map(({ v, consecutivi, totale }) => li(
      `<strong>${esc(nomeAnalita(v.analita))}</strong>: ${esc(fmtNum(v.valore))} ${esc(v.unita)} <span class="badge ${v.flag === "H" ? "alto" : "basso"}">${v.flag === "H" ? "alto" : "basso"}</span>
       <div class="meta">${fmtData(v.data)} · rif. ${esc(rifTesto(v))} · ${consecutivi > 1 ? `${consecutivi} misure consecutive fuori range` : "prima misura fuori range dopo valori nella norma"} (su ${totale})</div>`)).join("")}</ul>` : `<p class="vuoto">Nessuno.</p>`}
    <h2>Tendenze nelle ultime 3 misure</h2>
    ${p.tendenze.length ? `<ul class="lista-semplice">${p.tendenze.map(({ v, verso, punti }) => li(
      `<strong>${esc(nomeAnalita(v.analita))}</strong> ${verso}: ${punti.map((x) => `${esc(fmtNum(x.valore))} (${fmtDataBreve(x.data)})`).join(" → ")} ${esc(v.unita)}
       <div class="meta">rif. ${esc(rifTesto(v)) || "—"}${fuori(v) ? " · ultimo valore fuori range" : " · ultimo valore nel range"}</div>`)).join("")}</ul>` : `<p class="vuoto">Nessuna.</p>`}
    <h2>Controlli indicati nei documenti</h2>
    <p class="nota">La data prevista è calcolata dalla data del documento. "Data superata" non significa "non fatto": l'app non lo sa. Puoi indicarlo nel file .md aggiungendo le colonne <code>stato</code> o <code>eseguito_il</code> alla tabella dei controlli.</p>
    ${p.controlli.length ? listaControlli(p.controlli.filter((c) => !c.vecchio)) + (p.controlli.some((c) => c.vecchio) ? `<details><summary class="info">Controlli con data o documento di oltre un anno fa (${p.controlli.filter((c) => c.vecchio).length})</summary>${listaControlli(p.controlli.filter((c) => c.vecchio))}</details>` : "") : `<p class="vuoto">Nessuno.</p>`}
  `;
}

// =====================================================================
// Sintesi: pacchetto da incollare in Claude (opzione B)
// =====================================================================
const PROMPT_SINTESI = `Sei un assistente che aiuta un paziente a preparare il confronto con il proprio medico. Qui sotto trovi i dati sanitari del paziente, trascritti da referti originali e verificati da lui.

Scrivi in italiano una sintesi del quadro clinico DOCUMENTATO, con queste regole:
1. Ogni affermazione deve citare il documento da cui viene (id e data). Distingui sempre ciò che è scritto nei referti da eventuali tue inferenze, e segnala queste ultime come tali.
2. Struttura: (a) quadro sintetico; (b) valori fuori range e tendenze, con date; (c) diagnosi riportate e loro evoluzione nei documenti; (d) controlli indicati nei documenti e loro stato apparente; (e) domande da portare al medico; (f) limiti di questa sintesi.
3. Le indicazioni devono essere formulate come punti da discutere con il medico. Non formulare diagnosi, non proporre terapie né modifiche ai farmaci.
4. Nella sezione limiti indica cosa manca (es. esame obiettivo attuale, sintomi attuali, documenti citati ma non disponibili, valori citati non confermati da referto originale) e quindi cosa la sintesi non può valutare.
5. Non dare per scontato che un controllo sia stato o non sia stato eseguito: se non c'è un documento, dillo.
6. Se trovi incongruenze tra documenti (es. allergie, valori citati diversi dagli originali), segnalale.`;

const LIMITE_PARTE = 12000; // caratteri per parte: un testo incollato molto lungo può arrivare troncato

function costruisciPacchetto(usaFiltri) {
  const docs = usaFiltri ? documentiFiltrati().slice().reverse() : DATI.documenti.slice();
  const codice = new Map(docs.map((d, i) => [d.id, "D" + String(i + 1).padStart(2, "0")]));
  const C = (id) => codice.get(id) || "?";
  const q = DATI.quadro || {};
  const r = [];
  r.push("=== DATI ===", `Data del pacchetto: ${fmtData(oggiISO())}`);
  if (q.paziente) r.push(`Paziente: ${q.paziente}`);
  r.push(usaFiltri ? `Ambito: ${descriviFiltro()}` : "Ambito: tutti i documenti disponibili");

  r.push("", "--- Elenco documenti (codice = id del documento, citalo così: D05 = id completo) ---");
  for (const d of docs) r.push(`${C(d.id)} = ${d.id} | ${TIPO_SING[d.tipo] || d.tipo} | ${fmtData(d.data)} | ${d.struttura}`);

  r.push("", `--- Quadro attuale, dichiarato dal paziente (aggiornato: ${q.aggiornato ? fmtData(q.aggiornato) : "data non indicata"}) ---`);
  const tabTxt = (rs) => rs && rs.length ? rs.map((x) => "- " + Object.entries(x).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join("; ")).join("\n") : "- (nessuno indicato)";
  r.push("Farmaci in uso:", tabTxt(q.farmaci_in_uso), "Farmaci sospesi:", tabTxt(q.farmaci_sospesi), "Allergie e intolleranze:", tabTxt(q.allergie));

  r.push("", "--- Diagnosi riportate nei documenti (testo originale) ---");
  for (const d of docs) for (const dg of d.diagnosi) r.push(`- ${C(d.id)} ${d.data}: ${dg}`);

  r.push("", "--- Controlli indicati nei documenti (data prevista = calcolata dalla data del documento) ---");
  let nc = 0;
  for (const d of docs) for (const c of d.controlli) {
    nc++;
    r.push(`- ${C(d.id)} ${c.controllo}: ${c.indicazione}${c.data_prevista ? ` (prevista ${c.data_prevista})` : ""}${c.stato || c.eseguito_il ? ` — segnato dal paziente: ${[c.stato, c.eseguito_il].filter(Boolean).join(" ")}` : " — esecuzione non documentata"}`);
  }
  if (!nc) r.push("- (nessuno)");

  r.push("", "--- Valori di laboratorio e parametri: per analita, data valore [H/L] codice-documento; il range è indicato una volta e ripetuto solo quando cambia ---");
  const per = {};
  const ids = new Set(docs.map((d) => d.id));
  for (const v of VALORI) if (ids.has(v.doc) && v.num != null) (per[`${v.analita}|${v.unita}`] ||= []).push(v);
  const chiavi = Object.keys(per).sort((a, b) => ORDINE_GRUPPI.indexOf(gruppoDi(a.split("|")[0])) - ORDINE_GRUPPI.indexOf(gruppoDi(b.split("|")[0])) || ordineAnalita(a.split("|")[0]) - ordineAnalita(b.split("|")[0]));
  let gruppo = null;
  for (const k of chiavi) {
    const [id, u] = k.split("|"), vs = per[k];
    if (gruppoDi(id) !== gruppo) { gruppo = gruppoDi(id); r.push(`# ${gruppo}`); }
    let rifPrec = null; const pezzi = [];
    for (const v of vs) {
      const rif = rifTesto(v, true) || "n.d.";
      const val = `${v.data} ${v.valore}${v.flag ? " " + v.flag : ""} ${C(v.doc)}`;
      pezzi.push(rif !== rifPrec ? `[rif ${rif}] ${val}` : val);
      rifPrec = rif;
    }
    r.push(`${nomeAnalita(id)} (${u || "senza unità"}): ${pezzi.join("; ")}`);
  }

  r.push("", "--- Risultati qualitativi ---");
  let nq = 0;
  for (const d of docs) for (const x of d.qualitativi) { nq++; r.push(`- ${C(d.id)} ${d.data} ${x.esame}: ${x.esito}${x.riferimento ? ` (rif: ${x.riferimento})` : ""}`); }
  if (!nq) r.push("- (nessuno)");

  r.push("", "--- Testo di visite, ricoveri, pronto soccorso, imaging ed endoscopie (sezioni originali) ---");
  for (const d of docs) {
    if (eLab(d) && !d.citati.length) continue;
    r.push("", `### ${C(d.id)} ${TIPO_SING[d.tipo] || d.tipo}, ${fmtData(d.data)}`);
    for (const sz of d.sezioni) {
      if (/^controlli indicati/i.test(sz.titolo)) continue; // già nella sezione controlli
      if (TITOLI_STRUTTURATI.test(sz.titolo) && !sz.testo) continue;
      if (sz.testo) r.push(`[${sz.titolo}] ${sz.testo.replace(/\*\*/g, "").replace(/\n+/g, " / ")}`);
      for (const t of sz.tabelle) for (const x of t.righe) r.push(`  - ${Object.values(x).filter(Boolean).join(" | ")}`);
    }
    if (d.citati.length) r.push("[Valori citati nel testo, fonte secondaria, non confermati da referto] " + d.citati.map((c) => `${c.data_citata} ${c.nome_originale || c.analita} ${c.valore}${c.unita ? " " + c.unita : ""}`).join("; "));
    for (const v of d.vaccinazioni) r.push("  - " + Object.entries(v).filter(([, x]) => x).map(([k, x]) => `${k}: ${x}`).join("; "));
  }
  return r.join("\n");
}

// Divide il pacchetto in parti sotto LIMITE_PARTE, tagliando solo a fine riga.
// Ogni parte dichiara il proprio numero e termina con un marcatore: chi legge può accorgersi se manca qualcosa.
function partiPacchetto(dati) {
  const righe = dati.split("\n"), blocchi = [];
  let cur = [];
  const len = (a) => a.reduce((n, x) => n + x.length + 1, 0);
  for (const riga of righe) {
    const limite = blocchi.length === 0 ? LIMITE_PARTE - PROMPT_SINTESI.length - 900 : LIMITE_PARTE - 300;
    if (cur.length && len(cur) + riga.length + 1 > limite) { blocchi.push(cur); cur = []; }
    cur.push(riga);
  }
  if (cur.length) blocchi.push(cur);
  const n = blocchi.length, totRighe = righe.length;
  const istruzioni = PROMPT_SINTESI + `

7. I dati arrivano in ${n} ${n === 1 ? "parte" : "parti"} (${totRighe} righe di dati in tutto). Ogni parte termina con la riga "=== FINE PARTE k/${n} ===". ${n > 1 ? `Dopo ogni parte tranne l'ultima rispondi solo "Ricevuta parte k/${n}". Scrivi la sintesi solo dopo la parte ${n}/${n}.` : ""} Se una parte non termina con la sua riga di fine, oppure le righe ricevute non corrispondono al totale, il testo è arrivato troncato: non scrivere la sintesi, dimmi quale parte rimandare.`;
  return blocchi.map((b, i) => (i === 0 ? istruzioni + "\n\n" : `Parte ${i + 1}/${n} dei dati (continua dalla parte ${i}).\n\n`) + b.join("\n") + `\n\n=== FINE PARTE ${i + 1}/${n} (${b.length} righe di dati) ===`);
}

async function copia(testo, esitoEl) {
  let ok = false;
  try { await navigator.clipboard.writeText(testo); ok = true; } catch {
    const ta = $("#testo-sintesi"); ta.value = testo; ta.focus(); ta.select();
    try { ok = document.execCommand("copy"); } catch { ok = false; }
  }
  esitoEl.textContent = ok ? "copiata negli appunti" : "selezionala e copiala a mano";
}

function renderSintesi() {
  const p = calcolaPromemoria();
  const el = $("#vista-sintesi");
  el.innerHTML = `
    <h2>Prepara la sintesi</h2>
    <p class="info">Genera istruzioni e dati da incollare in una chat con Claude. L'app non invia nulla: decidi tu se e dove incollarlo.</p>
    ${p.avvisi.map((a) => `<div class="avviso-box">${esc(a)}</div>`).join("")}
    <label class="check"><input type="checkbox" id="chk-sintesi-filtri"> Usa i filtri attuali (altrimenti tutti i documenti)</label>
    <div class="azioni-lista"><button class="primario" id="btn-prepara">Prepara</button><span class="info" id="info-pacchetto"></span></div>
    <div id="parti"></div>
    <textarea id="testo-sintesi" readonly placeholder="Anteprima del testo." hidden></textarea>
    <p class="nota">Un testo incollato molto lungo può arrivare troncato: per questo il pacchetto è diviso in parti da copiare e incollare una alla volta, nell'ordine, nella stessa chat. Il testo contiene dati sanitari in chiaro: dopo averlo incollato, svuota gli appunti se usi un dispositivo condiviso.</p>`;
  $("#btn-prepara").onclick = () => {
    const parti = partiPacchetto(costruisciPacchetto($("#chk-sintesi-filtri").checked));
    const tot = parti.reduce((n, x) => n + x.length, 0);
    $("#info-pacchetto").textContent = `${parti.length} ${parti.length === 1 ? "parte" : "parti"} · ${tot.toLocaleString("it-IT")} caratteri`;
    $("#parti").innerHTML = `<ul class="lista-semplice">${parti.map((x, i) => `<li><button class="piccolo" data-parte="${i}">Copia parte ${i + 1}/${parti.length}</button> <span class="meta">${x.length.toLocaleString("it-IT")} caratteri</span> <span class="meta" id="esito-${i}"></span></li>`).join("")}</ul>
      <button class="piccolo" id="btn-scarica">Scarica come file .txt</button>`;
    $("#parti").onclick = (e) => {
      const b = e.target.closest("button[data-parte]");
      if (b) { const i = Number(b.dataset.parte); copia(parti[i], $("#esito-" + i)); b.closest("li").classList.add("copiata"); }
      if (e.target.id === "btn-scarica") {
        const url = URL.createObjectURL(new Blob([parti.join("\n\n")], { type: "text/plain;charset=utf-8" }));
        const a = document.createElement("a"); a.href = url; a.download = `sintesi_referti_${oggiISO()}.txt`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
    };
    const ta = $("#testo-sintesi"); ta.hidden = false; ta.value = parti.join("\n\n");
  };
}

// =====================================================================
// Stampa / PDF
// =====================================================================
function apriStampa() {
  const n = selezionePDF.size;
  $("#riga-solo-selezionati").hidden = !n;
  $("#s-solo-selezionati").checked = true;
  $("#stampa-info").innerHTML = n
    ? `Verranno inclusi i <strong>${n} documenti selezionati</strong> (il filtro sui valori resta attivo: ${filtro.valori === "fuori" ? "solo fuori range" : "tutti i valori"}).`
    : `Verrà incluso ciò che corrisponde ai filtri attuali.<br>${esc(descriviFiltro())}`;
  const dlg = $("#dlg-stampa");
  dlg.returnValue = "";
  dlg.showModal();
}
function generaStampa() {
  const opz = { quadro: $("#s-quadro").checked, diagnosi: $("#s-diagnosi").checked, tabella: $("#s-tabella").checked, grafici: $("#s-grafici").checked, documenti: $("#s-documenti").checked, completo: $("#s-testo-completo").checked };
  const usaSel = selezionePDF.size && $("#s-solo-selezionati").checked;
  const docs = usaSel ? DATI.documenti.filter((d) => selezionePDF.has(d.id)) : documentiFiltrati().slice().reverse();
  const ids = new Set(docs.map((d) => d.id));
  const date = docs.map((d) => d.data).filter(Boolean).sort();
  const q = DATI.quadro || {};
  let h = `<h1>Riepilogo referti</h1>
    <div class="intest">
      Generato il ${fmtData(oggiISO())} dal paziente con un'applicazione personale, a partire da trascrizioni dei referti originali verificate dal paziente.<br>
      <strong>Contenuto:</strong> ${usaSel ? `${docs.length} documenti selezionati` : esc(descriviFiltro())}${date.length ? ` · documenti dal ${fmtData(date[0])} al ${fmtData(date[date.length - 1])}` : ""}.<br>
      <span class="avvertenza">I valori fuori range sono quelli segnalati dal laboratorio (o, se non segnalati, calcolati sul range del referto: indicati con *). In caso di dubbio fa fede il referto originale.</span>
    </div>`;
  if (opz.quadro) {
    const t = (rs, cols) => rs && rs.length ? `<table><tr>${cols.map((c) => `<th>${esc(c.replace(/_/g, " "))}</th>`).join("")}</tr>${rs.map((r) => `<tr>${cols.map((c) => `<td>${esc(r[c] || "")}</td>`).join("")}</tr>`).join("")}</table>` : `<p>Nessuno indicato.</p>`;
    h += `<h2>Farmaci e allergie <span class="avvertenza">(dichiarati dal paziente, aggiornati al ${q.aggiornato ? fmtData(q.aggiornato) : "—"})</span></h2>
      <h3>Farmaci in uso</h3>${t(q.farmaci_in_uso, ["farmaco", "dosaggio", "frequenza", "dal", "prescritto_da", "note"])}
      ${q.farmaci_sospesi && q.farmaci_sospesi.length ? `<h3>Farmaci sospesi</h3>${t(q.farmaci_sospesi, ["farmaco", "dosaggio", "dal", "al", "motivo"])}` : ""}
      <h3>Allergie e intolleranze</h3>${t(q.allergie, ["sostanza", "reazione", "accertata_da", "note"])}`;
  }
  if (opz.diagnosi) {
    const dg = docs.flatMap((d) => d.diagnosi.map((x) => ({ d, x })));
    if (dg.length) h += `<h2>Diagnosi riportate nei documenti</h2><table><tr><th>Data</th><th>Diagnosi (testo del documento)</th><th>Documento</th></tr>${dg.map(({ d, x }) => `<tr><td>${fmtData(d.data)}</td><td>${esc(x)}</td><td>${esc(TIPO_SING[d.tipo])} · ${esc(titoloDoc(d))}</td></tr>`).join("")}</table>`;
  }
  const vals = VALORI.filter((v) => ids.has(v.doc) && analitaAmmesso(v.analita) && v.num != null);
  const per = {};
  for (const v of vals) (per[v.analita] ||= []).push(v);
  if (filtro.valori === "fuori") for (const k of Object.keys(per)) if (!per[k].some(fuori)) delete per[k];
  const graf = graficiPerAnalita(per);
  if (opz.tabella && graf.length) {
    h += `<h2>Valori di laboratorio e parametri</h2>${filtro.valori === "fuori" ? `<p class="avvertenza">Analiti con almeno un valore fuori range nel periodo; per ciascuno sono riportati tutti i valori del periodo.</p>` : ""}`;
    let gruppo = null;
    for (const g of graf) {
      const gr = gruppoDi(g.id);
      if (gr !== gruppo) { if (gruppo) h += `</table>`; h += `<h3>${esc(gr)}</h3><table><thead><tr><th>Analita</th><th>Unità</th><th>Rif. (ultimo)</th><th>Valori (data: valore)</th></tr></thead>`; gruppo = gr; }
      const ult = g.punti[g.punti.length - 1];
      h += `<tr><td>${esc(nomeAnalita(g.id))}</td><td>${esc(g.unita)}</td><td>${esc(rifTesto(ult))}${rangeVariabile(g.punti) ? " (variato)" : ""}</td><td>${g.punti.map((p) => `${fmtDataBreve(p.data)}: ${fuori(p) ? `<b>${esc(fmtNum(p.valore))} ${p.flag}${p.flag_calcolato ? "*" : ""}</b>` : esc(fmtNum(p.valore))}`).join(" · ")}</td></tr>`;
    }
    h += `</table>`;
  }
  const qual = docs.flatMap((d) => d.qualitativi.map((r) => ({ d, r })));
  if (opz.tabella && qual.length && filtro.valori === "tutti") h += `<h3>Risultati qualitativi</h3><table><tr><th>Data</th><th>Esame</th><th>Esito</th><th>Riferimento</th></tr>${qual.map(({ d, r }) => `<tr><td>${fmtData(d.data)}</td><td>${esc(r.esame)}</td><td>${esc(r.esito)}</td><td>${esc(r.riferimento)}</td></tr>`).join("")}</table>`;
  if (opz.grafici && graf.length) {
    const multi = graf.filter((g) => g.punti.length >= 2);
    if (multi.length) h += `<h2>Andamenti (analiti con almeno 2 misure)</h2><p class="avvertenza">Banda verde: range di riferimento dell'ultimo referto. Punti vuoti: valori fuori range.${optGrafici.tendenza ? " Linea tratteggiata: retta di tendenza (regressione lineare sui valori del periodo, almeno 3 misure); descrive i punti, non è una previsione." : ""}</p><div class="grafici">${multi.map((g) => `<div class="graf"><div class="nome">${esc(etichettaConUnita(g.id, g.unita))}</div>${optGrafici.tendenza && tendenzaLineare(g.punti) ? `<div class="avvertenza">${esc(fmtTendenza(tendenzaLineare(g.punti), g.unita))}</div>` : ""}${grafico(g.punti, { w: 420, h: 150, titolo: nomeAnalita(g.id) })}</div>`).join("")}</div>`;
  }
  if (opz.documenti) {
    const nonLab = docs.filter((d) => !eLab(d));
    if (nonLab.length) {
      h += `<h2>Visite, ricoveri, pronto soccorso, imaging, endoscopie, vaccinazioni</h2>`;
      for (const d of nonLab) {
        h += `<div class="doc"><h3>${fmtData(d.data)} · ${esc(TIPO_SING[d.tipo])} · ${esc(titoloDoc(d))}</h3><p class="avvertenza">${esc(d.struttura)}</p>`;
        if (d.vaccinazioni.length) h += `<table><tr>${Object.keys(d.vaccinazioni[0]).map((c) => `<th>${esc(c.replace(/_/g, " "))}</th>`).join("")}</tr>${d.vaccinazioni.map((r) => `<tr>${Object.values(r).map((x) => `<td>${esc(x)}</td>`).join("")}</tr>`).join("")}</table>`;
        h += sezioniTesto(d, !opz.completo).replace(/<h3>/g, "<p><b>").replace(/<\/h3>/g, "</b></p>").replace(/<h4>/g, "<p><i>").replace(/<\/h4>/g, "</i></p>").replace(/class="tab-scroll"|class="tab"/g, "");
        if (d.controlli.length) h += `<p><b>Controlli indicati:</b> ${d.controlli.map((c) => `${esc(c.controllo)} (${esc(c.indicazione)})`).join("; ")}</p>`;
        h += `</div>`;
      }
    }
  }
  h += `<div class="piede">Documento di sintesi non clinico preparato dal paziente. Fonti: referti del Fascicolo Sanitario Elettronico e di strutture sanitarie, trascritti e verificati dal paziente.</div>`;
  $("#stampa").innerHTML = h;
}

// =====================================================================
// Navigazione e ciclo di vita
// =====================================================================
let vistaAttiva = "documenti";
function renderVista() {
  if (!DATI) return;
  $$(".vista").forEach((v) => (v.hidden = v.id !== `vista-${vistaAttiva}`));
  $$(".scheda").forEach((s) => s.classList.toggle("attiva", s.dataset.vista === vistaAttiva));
  $("#filtri").hidden = vistaAttiva === "promemoria";
  ({ documenti: renderDocumenti, andamenti: renderAndamenti, promemoria: renderPromemoria, sintesi: renderSintesi })[vistaAttiva]();
}
function mostraApp() {
  $("#schermata-sblocco").hidden = true;
  $("#app").hidden = false;
  const n = DATI.documenti.length;
  $("#info-dati").textContent = `${n} documenti · dati del ${fmtData((DATI.generato || "").slice(0, 10))}`;
  costruisciUIFiltri();
  aggiornaUIFiltri();
  renderVista();
}
function alertBreve(t) {
  let el = $("#toast");
  if (!el) { el = document.createElement("div"); el.id = "toast"; el.className = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
  el.textContent = t; el.hidden = false;
  clearTimeout(alertBreve._t); alertBreve._t = setTimeout(() => (el.hidden = true), 6000);
}
function blocca() {
  DATI = null; VALORI = []; selezionePDF.clear(); passCorrente = null;
  $$(".vista").forEach((v) => (v.innerHTML = ""));
  $("#stampa").innerHTML = "";
  $("#app").hidden = true;
  $("#schermata-sblocco").hidden = false;
  $("#input-passphrase").value = "";
  preparaSblocco();
}
async function preparaSblocco() {
  const salvato = await idb.get("busta");
  bustaCorrente = salvato ? salvato.busta : null;
  $("#sblocco-file-salvato").hidden = !salvato;
  $("#sblocco-scelta-file").hidden = !!salvato;
  $("#btn-cambia-file").hidden = !salvato;
  if (salvato) $("#info-file-salvato").textContent = `${salvato.nome} (caricato il ${fmtData(salvato.quando.slice(0, 10))})`;
  $("#sblocco-errore").textContent = "";
  const bio = await idb.get("impronta");
  $("#btn-sblocca-impronta").hidden = !(bio && salvato && await bioDisponibile());
}
async function sbloccaConImpronta() {
  const err = $("#sblocco-errore"), b = $("#btn-sblocca-impronta");
  err.textContent = "";
  if (!bustaCorrente) { err.textContent = "Nessun file dati salvato su questo dispositivo."; return; }
  b.disabled = true;
  try {
    const pass = await passphraseDaImpronta();
    let dati;
    try { dati = await decifra(bustaCorrente, pass); }
    catch { throw new Error("La passphrase salvata non apre questo file (forse il file è stato rigenerato con un'altra passphrase): sblocca con la passphrase e riattiva l'impronta."); }
    passCorrente = pass;
    preparaDati(dati);
    mostraApp();
  } catch (e) {
    err.textContent = messaggioWebAuthn(e);
  } finally { b.disabled = false; }
}
async function sblocca() {
  const err = $("#sblocco-errore");
  err.textContent = "";
  const f = $("#input-file").files[0];
  let nomeFile = null;
  try {
    if (f) { bustaCorrente = JSON.parse(await f.text()); nomeFile = f.name; }
  } catch { err.textContent = "Il file scelto non è leggibile."; return; }
  if (!bustaCorrente) { err.textContent = "Scegli il file dati."; return; }
  const pass = $("#input-passphrase").value;
  if (!pass) { err.textContent = "Inserisci la passphrase."; return; }
  $("#btn-sblocca").disabled = true; $("#btn-sblocca").textContent = "Decifratura…";
  try {
    const dati = await decifra(bustaCorrente, pass);
    passCorrente = pass;
    if (nomeFile && $("#chk-ricorda-file").checked) await idb.set("busta", { busta: bustaCorrente, nome: nomeFile, quando: new Date().toISOString() });
    if (nomeFile && !$("#chk-ricorda-file").checked) await idb.del("busta");
    $("#input-passphrase").value = "";
    $("#input-file").value = "";
    preparaDati(dati);
    mostraApp();
  } catch (e) {
    err.textContent = e.message || "Errore di decifratura.";
  } finally {
    $("#btn-sblocca").disabled = false; $("#btn-sblocca").textContent = "Sblocca";
  }
}


// =====================================================================
// Sblocco con impronta: passkey WebAuthn con estensione PRF.
// Il passkey restituisce, dopo la verifica biometrica, un segreto stabile da cui
// si deriva (HKDF) una chiave AES-GCM che cifra la passphrase. Sul dispositivo
// resta solo la passphrase cifrata; il segreto non viene mai salvato.
// =====================================================================
const BIO_INFO = new TextEncoder().encode("referti-impronta-v1");
const rnd = (n) => crypto.getRandomValues(new Uint8Array(n));
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
let passCorrente = null; // solo in memoria mentre l'app è sbloccata

async function bioDisponibile() {
  try {
    return !!(window.PublicKeyCredential && window.isSecureContext && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
  } catch { return false; }
}
async function chiaveDaPrf(prf, salt) {
  const base = await crypto.subtle.importKey("raw", prf, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt, info: BIO_INFO }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function prfDaPasskey(credId, salt) {
  const cred = await navigator.credentials.get({ publicKey: {
    challenge: rnd(32), timeout: 60000, userVerification: "required",
    allowCredentials: [{ type: "public-key", id: credId }],
    extensions: { prf: { eval: { first: salt } } },
  } });
  const r = cred.getClientExtensionResults().prf;
  if (!r || !r.results || !r.results.first) throw new Error("Il passkey non ha restituito il segreto (estensione PRF non supportata da questo dispositivo o gestore).");
  return r.results.first;
}
function messaggioWebAuthn(e) {
  if (e && e.name === "NotAllowedError") return "Operazione annullata o non autorizzata.";
  if (e && e.name === "InvalidStateError") return "Esiste già un passkey per questa app su questo dispositivo.";
  return (e && e.message) || "Errore durante la verifica.";
}
async function attivaImpronta() {
  if (!passCorrente) throw new Error("Blocca e sblocca con la passphrase, poi riprova.");
  const salt = rnd(32);
  const cred = await navigator.credentials.create({ publicKey: {
    rp: { name: "Referti" },
    user: { id: rnd(16), name: "referti", displayName: "Referti (archivio personale)" },
    challenge: rnd(32), timeout: 60000,
    pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "required", userVerification: "required" },
    extensions: { prf: { eval: { first: salt } } },
  } });
  const ext = cred.getClientExtensionResults().prf;
  if (!ext || ext.enabled === false) throw new Error("Questo dispositivo o gestore di passkey non supporta l'estensione PRF: lo sblocco con impronta non è disponibile.");
  const credId = new Uint8Array(cred.rawId);
  // alcuni gestori restituiscono il segreto già alla creazione, altri solo alla prima verifica
  const prf = ext.results && ext.results.first ? ext.results.first : await prfDaPasskey(credId, salt);
  const chiave = await chiaveDaPrf(prf, salt);
  const iv = rnd(12);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, chiave, new TextEncoder().encode(passCorrente));
  await idb.set("impronta", { credId: toB64(credId), salt: toB64(salt), iv: toB64(iv), ct: toB64(ct), creato: new Date().toISOString() });
}
async function passphraseDaImpronta() {
  const r = await idb.get("impronta");
  if (!r) throw new Error("Impronta non attiva su questo dispositivo.");
  const salt = b64(r.salt);
  const prf = await prfDaPasskey(b64(r.credId), salt);
  const chiave = await chiaveDaPrf(prf, salt);
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(r.iv) }, chiave, b64(r.ct)));
  } catch {
    throw new Error("Il segreto restituito dal passkey non corrisponde: disattiva e riattiva l'impronta.");
  }
}
async function disattivaImpronta() {
  const r = await idb.get("impronta");
  await idb.del("impronta");
  // Chiede al gestore di passkey di dimenticare il passkey, dove il browser lo consente (Signal API)
  try {
    if (r && PublicKeyCredential.signalUnknownCredential) {
      await PublicKeyCredential.signalUnknownCredential({ rpId: location.hostname, credentialId: r.credId.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") });
    }
  } catch { /* non supportato: il passkey resta nel gestore, si può eliminare a mano */ }
}
async function apriImpronta() {
  const dlg = $("#dlg-impronta"), stato = $("#impronta-stato"), err = $("#impronta-errore");
  err.textContent = "";
  const disp = await bioDisponibile(), r = await idb.get("impronta");
  stato.textContent = !disp ? "Questo dispositivo o browser non offre la verifica biometrica per le app web."
    : r ? `Attiva su questo dispositivo dal ${fmtData(r.creato.slice(0, 10))}.` : "Non attiva su questo dispositivo.";
  $("#btn-impronta-attiva").hidden = !disp || !!r;
  $("#btn-impronta-disattiva").hidden = !r;
  dlg.showModal();
}

// Blocco automatico: 15 minuti senza interazione, o 5 minuti con l'app in secondo piano
const MIN_INATTIVITA = 15, MIN_SFONDO = 5;
let ultimaAttivita = Date.now(), nascostaDa = null;
["click", "keydown", "touchstart", "scroll"].forEach((ev) => document.addEventListener(ev, () => (ultimaAttivita = Date.now()), { passive: true }));
setInterval(() => { if (DATI && Date.now() - ultimaAttivita > MIN_INATTIVITA * 60000) blocca(); }, 30000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) nascostaDa = Date.now();
  else if (DATI && nascostaDa && Date.now() - nascostaDa > MIN_SFONDO * 60000) blocca();
});

function init() {
  $("#btn-sblocca").addEventListener("click", sblocca);
  $("#input-passphrase").addEventListener("keydown", (e) => { if (e.key === "Enter") sblocca(); });
  $("#btn-cambia-file").addEventListener("click", () => { $("#sblocco-scelta-file").hidden = false; $("#sblocco-file-salvato").hidden = true; $("#btn-cambia-file").hidden = true; bustaCorrente = null; });
  $("#btn-blocca").addEventListener("click", blocca);
  $("#btn-sblocca-impronta").addEventListener("click", sbloccaConImpronta);
  $("#btn-impronta").addEventListener("click", apriImpronta);
  $("#btn-impronta-attiva").addEventListener("click", async () => {
    const err = $("#impronta-errore"); err.textContent = "";
    try { await attivaImpronta(); $("#dlg-impronta").close(); alertBreve("Impronta attivata: dalla prossima volta puoi sbloccare con l'impronta."); }
    catch (e) { err.textContent = messaggioWebAuthn(e); }
  });
  $("#btn-impronta-disattiva").addEventListener("click", async () => {
    await disattivaImpronta(); $("#dlg-impronta").close();
    alertBreve("Impronta disattivata e passphrase salvata cancellata. Se il passkey \"Referti\" resta in Gestore password di Google, puoi eliminarlo da lì.");
  });
  $$(".scheda").forEach((s) => s.addEventListener("click", () => { vistaAttiva = s.dataset.vista; renderVista(); window.scrollTo(0, 0); }));
  $("#btn-stampa").addEventListener("click", apriStampa);
  $("#dlg-stampa").addEventListener("close", () => {
    if ($("#dlg-stampa").returnValue === "stampa") { generaStampa(); setTimeout(() => window.print(), 50); }
  });
  window.addEventListener("afterprint", () => { $("#stampa").innerHTML = ""; });
  collegaFiltri();
  preparaSblocco();
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
}
document.addEventListener("DOMContentLoaded", init);
