/* ======= Utils dates ======= */
function toLocalDate(val){ const d=(val instanceof Date)?new Date(val):new Date(val+"T12:00:00"); d.setHours(12,0,0,0); return d; }
function clone(d){ return new Date(d.getTime()); }
function addDays(d, n){ const x=clone(d); x.setDate(x.getDate()+n); return x; }
function addWeeks(d, w){ return addDays(d, w*7); }
function formatFR(d){ return d.toLocaleDateString("fr-FR",{weekday:"short", day:"2-digit", month:"2-digit", year:"numeric"}); }
function formatICSDate(d){ const y=d.getFullYear(), m=String(d.getMonth()+1).padStart(2,"0"), da=String(d.getDate()).padStart(2,"0"); return `${y}${m}${da}`; }

/* ======= Jours fériés France ======= */
function easterDate(year){ const a=year%19,b=Math.floor(year/100),c=year%100,d=Math.floor(b/4),e=b%4,f=Math.floor((b+8)/25),g=Math.floor((b-f+1)/3),h=(19*a+b-d-g+15)%30,i=Math.floor(c/4),k=c%4,l=(32+2*e+2*i-h-k)%7,m=Math.floor((a+11*h+22*l)/451),month=Math.floor((h+l-7*m+114)/31),day=((h+l-7*m+114)%31)+1; return new Date(year,month-1,day,12,0,0,0); }
function holidaysFR(year){
  const P=easterDate(year);
  const jf=[ new Date(year,0,1,12), addDays(P,1), new Date(year,4,1,12), new Date(year,4,8,12),
             addDays(P,39), addDays(P,50), new Date(year,6,14,12), new Date(year,7,15,12),
             new Date(year,10,1,12), new Date(year,10,11,12), new Date(year,11,25,12) ];
  jf.forEach(d=>d.setHours(12,0,0,0)); return jf;
}
function makeHolidaySet(years){ const s=new Set(); years.forEach(y=>holidaysFR(y).forEach(d=>s.add(d.toDateString()))); return s; }

/* ======= Ajustements calendrier ======= */
function isWeekend(d){ const g=d.getDay(); return g===0||g===6; } // dimanche=0, samedi=6
function adjustForward(d, {excludeWE, holidaySet}){ let x=clone(d); while( (excludeWE&&isWeekend(x)) || (holidaySet&&holidaySet.has(x.toDateString())) ) x=addDays(x,1); return x; }
function adjustBackward(d, {excludeWE, holidaySet}){ let x=clone(d); while( (excludeWE&&isWeekend(x)) || (holidaySet&&holidaySet.has(x.toDateString())) ) x=addDays(x,-1); return x; }
function moveToNextDayRespecting(d, desiredDow, opts){
  // Autorise le samedi si explicitement choisi, même si excludeWE = true.
  const localOpts = {
    excludeWE: (opts.excludeWE && desiredDow !== 6), // samedi autorisé si choisi
    holidaySet: opts.holidaySet
  };
  let x=clone(d);
  while(x.getDay()!==desiredDow) x=addDays(x,1);
  return adjustForward(x, localOpts);
}

/* ======= Intervalles de base (semaines) ======= */
const BASE_INTERVALS_WEEKS = {
  aflibercept:  { "PRN": 8, "T&E": 8, "Dose de charge": 4 },
  ranibizumab:  { "PRN": 4, "T&E": 4, "Dose de charge": 4 },
  brolucizumab: { "PRN":12, "T&E":12, "Dose de charge": 4 },
};

/* ======= Calcul principal ======= */
function computeSchedule(params){
  const {
    regime, medicament,
    statut, ajustementSemaines,      // T&E uniquement
    intervalWeeks,                   // PRN / Dose de charge
    nbIVTSerie,
    nextIVT,
    jourIVT, jourDerniereIVT,
    controle, cote,
    excludeWeekends, excludeHolidays
  } = params;

  let stepWeeks;
  if(regime==="PRN" || regime==="Dose de charge"){
    stepWeeks = Math.max(1, Number(intervalWeeks||0) || BASE_INTERVALS_WEEKS[medicament]["Dose de charge"]);
  }else if(regime==="T&E"){
    const base = BASE_INTERVALS_WEEKS[medicament]?.["T&E"];
    if(!base) throw new Error("Combinaison molécule/régime non supportée");
    const adj = Number(ajustementSemaines||0);
    stepWeeks = base;
    if(statut==="exsudatif") stepWeeks = Math.max(2, base - adj);
    if(statut==="stable" || statut==="sec") stepWeeks = base + adj;
  }else{
    throw new Error("Régime inconnu");
  }

  let current = toLocalDate(nextIVT || new Date());
  const years = new Set([current.getFullYear(), current.getFullYear()+1]);
  const holidaySet = excludeHolidays ? makeHolidaySet([...years]) : null;
  const adjustOpts = { excludeWE: !!excludeWeekends, holidaySet };

  const events = [];

  for(let i=0;i<nbIVTSerie;i++){
    if(jourIVT){
      current = moveToNextDayRespecting(current, Number(jourIVT), adjustOpts);
    }else{
      current = adjustForward(current, adjustOpts);
    }

    if(i===nbIVTSerie-1 && jourDerniereIVT){
      current = moveToNextDayRespecting(current, Number(jourDerniereIVT), adjustOpts);
    }

    if( controle==="toutes" || (controle==="derniere" && i===nbIVTSerie-1) ){
      const ctl = adjustBackward(addDays(current,-7), adjustOpts);
      events.push({ type:"controle", date:ctl, label:"Contrôle" });
    }

    if(cote==="bilateral"){
      const d = adjustForward(current, adjustOpts);
      events.push({ type:"injection", date:d, eye:"OD", label:"IVT OD" });
      events.push({ type:"injection", date:d, eye:"OG", label:"IVT OG" });
    }else{
      const d = adjustForward(current, adjustOpts);
      events.push({ type:"injection", date:d, eye:cote, label:`IVT ${cote}` });
    }

    current = addWeeks(current, stepWeeks);
  }

  events.sort((a,b)=> a.date - b.date);
  return { events, stepWeeks };
}

/* ======= Export iCal ======= */
function toICS(events, {titlePrefix="EasIVT", description=""} = {}){
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//EasIVT//FR//"];
  const now=new Date(); const dtstamp=now.toISOString().replace(/[-:]/g,"").split(".")[0]+"Z";
  events.forEach((e,idx)=>{
    const dateStr=formatICSDate(e.date);
    const summary=`${titlePrefix} · ${e.label}`;
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${dateStr}-${idx}@easivt`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`DTSTART;VALUE=DATE:${dateStr}`);
    lines.push(`SUMMARY:${summary}`);
    if(description) lines.push(`DESCRIPTION:${description.replace(/\n/g,"\\n")}`);
    lines.push("END:VEVENT");
  });
  lines.push("END:VCALENDAR");
  return lines.join("\r\n");
}

/* ======= Rendu ======= */
function renderResults(container, events){
  if(!events.length){ container.innerHTML="<p>Aucun résultat.</p>"; return; }
  container.innerHTML = events.map(e=>{
    const chips=[ `<span class="badge">${e.type==="injection"?"Injection":"Contrôle"}</span>` ];
    if(e.eye) chips.push(`<span class="badge">${e.eye}</span>`);
    return `<div class="item"><div class="meta">${chips.join("")}</div><div>${formatFR(e.date)}</div></div>`;
  }).join("");
}

/* ======= Form helpers ======= */
function initDefaults(){
  const today = new Date().toISOString().slice(0,10);
  document.getElementById("nextIVT").value = today;
  applyRegimeVisibility();
}

function applyRegimeVisibility(){
  const regime = document.getElementById("regime").value;
  const teOnly = document.querySelectorAll(".te-only");
  const prnLoadOnly = document.querySelectorAll(".prn-load-only");
  const isTE = regime==="T&E";
  const isPRN = regime==="PRN";
  const isLoad= regime==="Dose de charge";

  teOnly.forEach(el => el.style.display = isTE ? "" : "none");
  prnLoadOnly.forEach(el => el.style.display = (isPRN || isLoad) ? "" : "none");

  const nbInjEl = document.getElementById("nbInj");
  if(isLoad){
    if(Number(nbInjEl.value) < 3) nbInjEl.value = 3;
    nbInjEl.min = 3; nbInjEl.max = 10;
  }else{
    nbInjEl.min = 1; nbInjEl.max = 50;
  }

  const intEl = document.getElementById("intervalWeeks");
  if(isPRN || isLoad){
    if(!intEl.value) intEl.value = 4;
  }
}

function getParamsFromForm(){
  const regime = document.getElementById("regime").value;
  const medicament = document.getElementById("medicament").value;
  const cote = document.getElementById("cote").value;
  const nbIVTSerie = Number(document.getElementById("nbInj").value||0);
  const nextIVT = document.getElementById("nextIVT").value || new Date().toISOString().slice(0,10);
  const jourIVTVal = document.getElementById("jourIVT").value;
  const jourDerniereIVTVal = document.getElementById("jourDerniere").value;
  const controle = document.getElementById("controle").value;
  const excludeWeekends = document.getElementById("excludeWE").checked;
  const excludeHolidays = document.getElementById("excludeJF").checked;

  const params = {
    regime, medicament, cote, nbIVTSerie, nextIVT,
    jourIVT: jourIVTVal ? Number(jourIVTVal) : null,
    jourDerniereIVT: jourDerniereIVTVal ? Number(jourDerniereIVTVal) : null,
    controle, excludeWeekends, excludeHolidays
  };

  if(regime==="T&E"){
    params.statut = document.getElementById("statut").value;
    params.ajustementSemaines = Number(document.getElementById("ajustement").value||0);
  }else{
    params.intervalWeeks = Number(document.getElementById("intervalWeeks").value||4);
  }

  return params;
}

/* ======= Bootstrap ======= */
window.addEventListener("DOMContentLoaded", ()=>{
  initDefaults();
  document.getElementById("regime").addEventListener("change", applyRegimeVisibility);

  const resultsEl = document.getElementById("results");
  const btnCalculer = document.getElementById("btnCalculer");
  const btnExport = document.getElementById("btnExport");
  const btnPrint = document.getElementById("btnPrint");

  let lastComputed = [];

  btnCalculer.addEventListener("click", ()=>{
    try{
      const params = getParamsFromForm();
      if(params.regime==="Dose de charge" && params.nbIVTSerie<3){
        params.nbIVTSerie = 3;
        document.getElementById("nbInj").value = 3;
      }
      const { events } = computeSchedule(params);
      lastComputed = events;
      renderResults(resultsEl, events);
    }catch(err){
      console.error(err);
      resultsEl.innerHTML = `<p style="color:#ffb4b4">Erreur : ${err.message}</p>`;
    }
  });

  btnExport.addEventListener("click", ()=>{
    if(!lastComputed.length){ alert("Calcule d'abord les dates 😊"); return; }
    const ics = toICS(lastComputed, { titlePrefix:"EasIVT", description:"Programme IVT généré localement" });
    const blob = new Blob([ics], {type:"text/calendar;charset=utf-8"});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href=url; a.download="EasIVT.ics"; a.click(); URL.revokeObjectURL(url);
  });

  btnPrint.addEventListener("click", ()=> window.print());
});
