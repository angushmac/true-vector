(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const data = globalThis.TrueVectorData;
  const freshFix = f => !!f && !state.gpsError && Date.now() - f.timestamp < 15000;
  let storageMessages = new Set();
  function storageWarning(message) {
    storageMessages.add(message);
    $("storageStatus").textContent = [...storageMessages].join(" ");
  }
  function load(key, fallback, validate = () => true) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return fallback;
      const value = JSON.parse(raw);
      if (!validate(value)) throw Error("invalid data");
      return value;
    } catch (_) {
      storageWarning("Could not read " + key + ".");
      return fallback;
    }
  }
  function store(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
      return true;
    } catch (_) {
      storageWarning("Could not save " + key + ". Export a backup before closing.");
      return false;
    }
  }
  const NM_METRES = 1852;
  const FT_PER_METRE = 3.280839895;
  const state = { target:null, watchId:null, fix:null, previousRange:null, previousTime:null, closingRates:[], lastEta:null };

  let breadcrumbs=[], activationFix=null;
  function captureOrigin(){const f=state.fix;activationFix=freshFix(f)&&f.accuracy<=30?{lat:f.latitude,lon:f.longitude}:null;}
  const trunc5 = n => Number(String(n).includes("e")?Math.trunc(n*100000)/100000:String(n).replace(/(\.\d{5})\d+$/, "$1"));
  const sortName = (a,b) => a.localeCompare(b,"en",{numeric:true,sensitivity:"base"});
  const fmt = (n, digits=1) => Number.isFinite(n) ? n.toFixed(digits) : "—";
  const norm360 = n => (n % 360 + 360) % 360;
  const roundTo2 = n => Math.round(n / 2) * 2;

  function distanceAndBearing(lat1, lon1, lat2, lon2) {
    const rad = Math.PI / 180, R = 6371008.8;
    const p1=lat1*rad, p2=lat2*rad, dp=(lat2-lat1)*rad, dl=(lon2-lon1)*rad;
    const a=Math.sin(dp/2)**2 + Math.cos(p1)*Math.cos(p2)*Math.sin(dl/2)**2;
    const c=2*Math.atan2(Math.sqrt(Math.min(1,a)),Math.sqrt(Math.max(0,1-a)));
    const y=Math.sin(dl)*Math.cos(p2);
    const x=Math.cos(p1)*Math.sin(p2)-Math.sin(p1)*Math.cos(p2)*Math.cos(dl);
    return { metres:R*c, bearing:norm360(Math.atan2(y,x)/rad) };
  }

  function mapPoint(destination, lat, lon, elevation, exaggeration) {
    const q=distanceAndBearing(destination.lat,destination.lon,lat,lon);
    const bearing=q.bearing*Math.PI/180;
    return {
      e:q.metres*Math.sin(bearing),
      n:q.metres*Math.cos(bearing),
      z:Number.isFinite(destination.elevation)&&Number.isFinite(elevation)
        ?(elevation-destination.elevation)/FT_PER_METRE*exaggeration:null
    };
  }

  function formatEta(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0 || seconds > 99*3600+59*60) return "--:--";
    const total=Math.round(seconds), mins=Math.floor(total/60), secs=total%60;
    return `${String(mins).padStart(2,"0")}:${String(secs).padStart(2,"0")}`;
  }

  function setConfidence(level, note) {
    $("slopeMetric").dataset.confidence=level;
    $("heightMetric").dataset.confidence=level;
    $("slopeNote").textContent=note;
    $("heightNote").textContent=note;
  }

  function updateEta(range, timestamp) {
    if (state.previousRange !== null && state.previousTime !== null) {
      const dt=(timestamp-state.previousTime)/1000;
      const dr=state.previousRange-range;
      if (dt >= 1 && dt <= 20 && Math.abs(dr) < 1000) {
        const rate=dr/dt;
        if (rate > 0.25) {
          state.closingRates.push(rate);
          if (state.closingRates.length>8) state.closingRates.shift();
        } else if (rate < -0.5) {
          state.closingRates=[];
        }
      }
    }
    state.previousRange=range;
    state.previousTime=timestamp;
    if (state.closingRates.length >= 3) {
      const sorted=[...state.closingRates].sort((a,b)=>a-b);
      const median=sorted[Math.floor(sorted.length/2)];
      const eta=range/median;
      $("eta").textContent=formatEta(eta);
      $("etaNote").replaceChildren(document.createTextNode("Closing at "),Object.assign(document.createElement("strong"),{textContent:`${(median*1.943844).toFixed(1)} kt`}));
    } else {
      $("eta").textContent="--:--";
      $("etaNote").textContent=state.closingRates.length ? "Establishing closing rate" : "Waiting for closing movement";
    }
  }

  // Shared geometric profile for both displays. No extrapolation beyond the leg.
  const legColour = final => final ? "#ff5555" : "#d6b43e";
  let referenceTime = null, referenceText = "";
  function profileHint(fp, now = Date.now()) {
    if(!fp||fp.low||!Number.isFinite(fp.reference)){
      referenceTime=null;
      referenceText="";
    } else if(referenceTime===null||now-referenceTime>=2500){
      referenceText="Path: "+Math.round(fp.reference/10)*10+"ft";
      referenceTime=now;
    }
    return referenceText;
  }
  function profile(f,t,prev,final){
    if(!f||!t||!Number.isFinite(f.altitude)||!Number.isFinite(t.elevation)||!freshFix(f))return null;
    const rad=Math.PI/180;
    let angle=final?(clampAngle(routeAngle)??clampAngle(Number($("angle").value))??3.5):0;
    let remaining=distanceAndBearing(f.latitude,f.longitude,t.lat,t.lon).metres;
    if(prev){
      if(!Number.isFinite(prev.elevation))return null;
      const leg=distanceAndBearing(prev.lat,prev.lon,t.lat,t.lon);
      if(leg.metres<=1)return null;
      const pos=distanceAndBearing(prev.lat,prev.lon,f.latitude,f.longitude);
      const along=pos.metres*Math.cos((pos.bearing-leg.bearing)*rad);
      remaining=leg.metres-Math.max(0,Math.min(leg.metres,along));
      angle=Math.atan2((prev.elevation-t.elevation)/FT_PER_METRE,leg.metres)/rad;
      if(final)angle=clampAngle(angle);
    }
    if(final&&remaining<=1)return null;
    const reference=t.elevation+remaining*FT_PER_METRE*Math.tan(angle*rad);
    const delta=f.altitude*FT_PER_METRE-reference;
    const deviation=final?Math.atan2(f.altitude-t.elevation/FT_PER_METRE,remaining)/rad-angle:delta;
    const low=!Number.isFinite(f.accuracy)||!Number.isFinite(f.altitudeAccuracy)||Math.hypot(f.accuracy,f.altitudeAccuracy)>30;
    return {angle,reference,delta,deviation,low};
  }
  function confirmAngle(raw){const n=Number(raw), v=clampAngle(n);if(v===null)throw Error("Enter a numeric glide angle");return n===v||confirm(`Angle ${n} degrees is outside 2.6 to 6.0. Use ${v} degrees instead?`)?v:null;}
  function render() {
    if (!freshFix(state.fix) || !state.target) return;
    const {latitude,longitude,altitude,altitudeAccuracy,accuracy}=state.fix;
    const result=distanceAndBearing(latitude,longitude,state.target.lat,state.target.lon);
    const nm=result.metres/NM_METRES;
    $("distance").textContent=fmt(nm,1);
    $("bearing").textContent=`${String(norm360(roundTo2(result.bearing))).padStart(3,"0")}°T`;
    const fresh=freshFix(state.fix);
    if(state.previousTime!==null&&state.fix.timestamp-state.previousTime>=15000) resetEta();
    if(fresh&&accuracy<=30&&state.previousTime!==state.fix.timestamp) updateEta(result.metres,state.fix.timestamp);
    if(!fresh||accuracy>30){resetEta();$("eta").textContent="--:--";$("etaNote").textContent="Waiting for reliable GPS";}
    $("distance").dataset.confidence=!fresh||!Number.isFinite(accuracy)||accuracy>30?"poor":accuracy<=10?"good":"moderate";
    $("pointer").style.visibility=fresh&&Number.isFinite(state.track)&&result.metres>accuracy?"visible":"hidden";
    $("northPointer").style.visibility=fresh&&Number.isFinite(state.track)&&accuracy<=30?"visible":"hidden";
    $("northPointer").style.transform=`rotate(${-state.track}deg)`;
    $("pointer").style.transform=`rotate(${result.bearing-state.track}deg)`;
    $("gs").replaceChildren(Object.assign(document.createElement("span"),{textContent:"GS ",className:"gs-label"}),document.createTextNode(fresh&&Number.isFinite(state.speed)?`${(state.speed*1.943844).toFixed(0)} kt`:"— kt"));
    const following=route[active+1], arrow=$("secondaryArrow"); arrow.style.visibility=following&&nm<=0.5&&fresh&&Number.isFinite(state.track)&&accuracy<=30?"visible":"hidden"; $("nextTrack").style.visibility=arrow.style.visibility; if(following){const track=distanceAndBearing(state.target.lat,state.target.lon,following.lat,following.lon).bearing;$("nextTrack").textContent=`Next ${String(Math.round(track)%360).padStart(3,"0")}°T`;} if(following)arrow.style.transform=`rotate(${distanceAndBearing(latitude,longitude,following.lat,following.lon).bearing-state.track}deg)`;

    $("positionAccuracy").textContent=Number.isFinite(accuracy) ? `Horizontal ±${Math.round(accuracy)} m | Vertical ${Number.isFinite(altitudeAccuracy)?"±"+Math.round(altitudeAccuracy*FT_PER_METRE)+" ft":"unknown"}` : "Unknown";
    $("gpsAltitude").textContent=Number.isFinite(altitude) ? `${Math.round(altitude*FT_PER_METRE)} ft (GPS)` : "Unavailable";

    if (Number.isFinite(state.target.elevation) && Number.isFinite(altitude)) {
      const heightMetres=state.target.elevation/FT_PER_METRE-altitude;
      const heightFeet=heightMetres*FT_PER_METRE;
      const roundedHeight=Math.round(heightFeet/25)*25;
      $("heightDiff").textContent=`${roundedHeight>=0?"+":""}${roundedHeight.toLocaleString("en-GB")} ft`;
      const horizontal=Math.max(0.01,result.metres);
      const slope=Math.atan2(heightMetres,horizontal)*180/Math.PI;
      $("slope").textContent=`${slope>=0?"+":""}${slope.toFixed(1)}°`;

      // The browser may not expose vertical accuracy. A missing value is deliberately treated as poor.
      // Horizontal GPS error is also considered because it affects the slope calculation.
      let confidence="poor", note="Low confidence — GPS altitude/datum uncertain";
      if (Number.isFinite(altitudeAccuracy) && Number.isFinite(accuracy)) {
        const combined=Math.hypot(altitudeAccuracy,accuracy);
        if (combined <= 10) { confidence="good"; note=`Good sensor confidence (approx. ±${Math.round(combined)} m)`; }
        else if (combined <= 30) { confidence="moderate"; note=`Moderate sensor confidence (approx. ±${Math.round(combined)} m)`; }
        else { confidence="poor"; note=`Low sensor confidence (approx. ±${Math.round(combined)} m)`; }
      }
      setConfidence(fresh?confidence:"poor",fresh?note:"Stale GPS fix");
      $("heightDiff").classList.toggle("flash",fresh&&confidence!=="poor"&&Math.abs(heightFeet)<Number($("flash").value));
      const prev=route[active-1], intermediate=active<route.length-1;
      const fp=profile(state.fix,state.target,prev,!intermediate);
      const delta=fp?.delta;
      const whites=intermediate?(delta>100?4:delta>50?3:delta>=0?2:delta>=-50?1:0):destinationWhites(fp?.deviation??0);
      $("papi").classList.toggle("destination",!intermediate);
      $("papi").classList.toggle("intermediate",intermediate);
      $("papi").setAttribute("aria-label",intermediate?"Experimental intermediate altitude deviation lights":"Experimental destination angle lights");
      $("papi").replaceChildren(...Array.from({length:4},(_,i)=>{const e=document.createElement("span");e.textContent="●";e.style.color=i<whites?"white":intermediate?"#b69a38":"#ff5555";return e;}));
      const showLights=!!fp;
      if(showLights){const label=document.createElement("span");label.className="angle-label";label.textContent=`${fp.angle.toFixed(1)}°`;$("papi").append(label);
        const hint=document.createElement("small");
        hint.className="profile-hint";
        hint.textContent=profileHint(fp);
        $("papi").append(hint);
      }else profileHint(null);
      $("papi").style.visibility=showLights?"visible":"hidden";
      $("papi").style.opacity=fp?.low?"0.65":"1";
      $("slopeNote").textContent=fp?(fp.low?"Low confidence | Experimental profile":note+" | Experimental profile"):"Profile unavailable: stale fix, missing altitude or undefined leg";
    } else {
      $("slope").textContent="—";
      $("heightDiff").textContent="—";
      $("papi").style.visibility="hidden"; $("heightDiff").classList.remove("flash");
      setConfidence("none", Number.isFinite(state.target.elevation) ? "Phone altitude unavailable" : "Target elevation not supplied");
    }
  }

  function updateTargetSummary() {
    if (!state.target) {
      $("targetSummary").textContent="No target selected";
      $("targetMeta").textContent="Enter coordinates below";
      return;
    }
    $("targetSummary").textContent=state.target.name || `${state.target.lat.toFixed(5)}, ${state.target.lon.toFixed(5)}`;
    $("targetMeta").textContent=`${state.target.lat.toFixed(5)}, ${state.target.lon.toFixed(5)}${Number.isFinite(state.target.elevation) ? ` · ${state.target.elevation} ft AMSL` : " · elevation unknown"}`;
  }

  function saveTarget() {
    if (!state.target) store("trueVectorTarget",null);
    else store("trueVectorTarget",JSON.stringify(state.target));
  }

  let route=[], active=0, points=[], saved={}, routeName="", routeAngle=null, savedAngles=Object.create(null);
  function clampAngle(v){return typeof v==="number"&&Number.isFinite(v)?Math.max(2.6,Math.min(6,v)):null;}
  function validAngle(v){return clampAngle(v)===v&&v!==null;}
  function destinationWhites(deltaDegrees){const minutes=deltaDegrees*60, eps=1e-9;return minutes>30+eps?4:minutes>10+eps?3:minutes>=-10-eps?2:minutes>=-30-eps?1:0;}
  function readRouteAngle(id){const raw=$(id).value.trim();if(!raw)return null;const v=confirmAngle(raw);if(v===null)throw Error("Angle not accepted; edit the value and try again.");$(id).value=v;return v;}
  
  let library=[], editing=null;
  const sameTarget=(a,b)=>a.name===b.name&&a.lat===b.lat&&a.lon===b.lon&&(a.elevation??null)===(b.elevation??null);
  function persistLibrary(){persistLibraries();}
  function listLibrary(){for(const id of ["targetLibrary","dest","finalWp","initialWp","wp4","wp5"]){const el=$(id),old=el.value;el.replaceChildren(new Option(id==="targetLibrary"?"Choose a stored target":"Choose target / none", ""),...library.map((t,i)=>({t,i})).filter(({t,i})=>id!=="targetLibrary"||String(i)===old||nameOf(t).toLowerCase().includes($("targetSearch").value.toLowerCase())).sort((a,b)=>sortName(nameOf(a.t),nameOf(b.t))).map(({t,i})=>new Option(`${nameOf(t)} | ${t.elevation??"?"} ft | ${t.lat.toFixed(5)}, ${t.lon.toFixed(5)}`,String(i))));el.value=old;}}
  function addLibrary(t){let i=library.findIndex(x=>sameTarget(x,t));if(i<0){library.push({...t});i=library.length-1;persistLibrary();}listLibrary();return i;}
  function chosen(){const v=$("targetLibrary").value;if(v===""||!library[Number(v)])throw Error("Choose a stored target first");return Number(v);}
  $("loadTarget").onclick=()=>attempt(()=>{editing=chosen();fill(library[editing]);$("updateStored").disabled=false;$("storeTarget").disabled=true;$("libraryStatus").textContent="Editing target. Save target changes when finished.";});
  $("newTarget").onclick=()=>{clearForm();$("targetName").focus();$("libraryStatus").textContent="Enter details and save new target.";};
  $("targetForm").onsubmit=e=>{e.preventDefault();attempt(()=>{if(editing!==null)throw Error("Use Save target changes");const t=formTarget();if(!t.name)throw Error("Enter a target name");const i=addLibrary(t);$("targetLibrary").value=String(i);$("libraryStatus").textContent="Target saved locally.";clearForm();});};
  $("updateStored").onclick=()=>attempt(()=>{if(editing===null)return;const t=formTarget();if(!t.name)throw Error("Enter a target name");if(!confirm("Update target? Saved routes retain their original details until edited."))return;library[editing]={...t};persistLibrary();listLibrary();clearForm();$("libraryStatus").textContent="Target updated.";});
  $("deleteTarget").onclick=()=>attempt(()=>{const i=chosen();if(!confirm("Delete "+nameOf(library[i])+" from library? Saved routes are unchanged."))return;library.splice(i,1);persistLibrary();clearForm();listLibrary();$("targetLibrary").value="";closeEditor();});
  $("useTarget").onclick=()=>attempt(()=>{const t=library[chosen()];breadcrumbs=[];captureOrigin();route=[{...t}];active=0;routeName="";routeAngle=null;select();});
  function nameOf(t){return t.name||`${t.lat.toFixed(5)}, ${t.lon.toFixed(5)}`;}
  function clearForm(){editing=null;$("updateStored").disabled=true;$("storeTarget").disabled=false;for(const id of ["targetName","latitude","longitude","targetElevation"])$(id).value="";}
  function parseCoord(value, limit) {
    let t=value.trim().toUpperCase().replace(/[−–]/g,"-");
    const h=t.match(/[NSEW]/g)||[];
    if(h.length>1||h.some(x=>limit===90?!/[NS]/.test(x):!/[EW]/.test(x)))return NaN;
    if(h.length&&!/^[NSEW]|[NSEW]$/.test(t))return NaN;
    t=t.replace(/[NSEW]/g,"").trim().replace(/[°º'′’"″”:]/g," ").trim();
    if(h.length){const width=limit===90?2:3;const m=t.match(new RegExp(`^(\\d{${width}})(\\d{2})(\\d{2}(?:\\.\\d+)?)$`));if(m)t=m.slice(1).join(" ");else {const dm=t.match(new RegExp(`^(\\d{${width}})(\\d{2}(?:\\.\\d+)?)$`));if(dm)t=dm.slice(1).join(" ");}}
    if(!/^[+-]?\d+(?:\.\d+)?(?:\s+\d+(?:\.\d+)?){0,2}$/.test(t))return NaN;
    const v=t.split(/\s+/).map(Number);if(v.slice(1).some(x=>x>=60)||v.slice(0,-1).some(x=>!Number.isInteger(x)))return NaN;
    if(h.length&&((t.startsWith("-")&&/[NE]/.test(h[0]))||(t.startsWith("+")&&/[SW]/.test(h[0]))))return NaN;
    const n=(t.startsWith("-")||/[SW]/.test(h[0]||"")?-1:1)*(Math.abs(v[0])+(v[1]||0)/60+(v[2]||0)/3600);return Math.abs(n)<=limit?n:NaN;
  }
  function parsePair(raw){const t=raw.trim().toUpperCase();let m=t.match(/^(\s*[NS][^NSEW]+)\s*([EW][^NSEW]+)$/)||t.match(/^([^NSEW]+[NS])\s*[,;]?\s*([^NSEW]+[EW])$/)||t.match(/^([^,;]+)[,;]([^,;]+)$/);return m?[parseCoord(m[1].replace(/[,;]$/,""),90),parseCoord(m[2],180)]:null;}
  function formTarget(){const raw=$("latitude").value, pair=parsePair(raw),lat=pair?pair[0]:parseCoord(raw,90),lon=pair?pair[1]:parseCoord($("longitude").value,180),t=$("targetElevation").value,elevation=t===""?null:Number(t);if(!Number.isFinite(lat)||!Number.isFinite(lon)||(t!==""&&!Number.isFinite(elevation)))throw Error("Invalid coordinates or altitude");return {name:$("targetName").value.trim(),lat:trunc5(lat),lon:trunc5(lon),elevation};}
  $("latitude").addEventListener("change",()=>{const p=parsePair($("latitude").value);if(p&&p.every(Number.isFinite)){$("latitude").value=trunc5(p[0]);$("longitude").value=trunc5(p[1]);}});
  function fill(t){$("targetName").value=t.name||"";$("latitude").value=trunc5(t.lat);$("longitude").value=trunc5(t.lon);$("targetElevation").value=t.elevation??"";}
  function resetEta(){state.previousRange=null;state.previousTime=null;state.closingRates=[];}
  let sequenceFrom = null;
  function select(persist=true){sequenceFrom=null;sequenceNear=null;profileHint(null);$("targetSummary").style.color=route.length?legColour(active===route.length-1):"";$("nextTrack").style.visibility="hidden";$("secondaryArrow").style.visibility="hidden";$("back").disabled=active===0;$("next").disabled=active+1>=route.length;state.target=route[active]||null;resetEta();updateTargetSummary();if(persist&&store("tvRoute",JSON.stringify({route,active,routeName,routeAngle})))saveTarget();$("routeProgress").replaceChildren(...route.map((t,i)=>{const el=document.createElement("div");el.className=(i===active?"active-leg":"inactive-leg")+(i===route.length-1?" destination-leg":" intermediate-leg");el.textContent=`${i===active?"▶ ":""}${i+1}. ${nameOf(t)}${Number.isFinite(t.elevation)?` · ${t.elevation} ft`:""}${i===route.length-1?" · Destination":""}`;return el;}));$("routeList").textContent=route.map((t,i)=>`${i===active?"▶ ":""}${i+1}. ${t.name||t.lat+", "+t.lon}`).join(" · ");if(state.target&&state.fix)render();}
  function attempt(fn){try{fn()}catch(e){alert(e.message)}}
  $("back").onclick=()=>{if(active>0){active--;select()}};
  $("routeSearch").oninput=listSaved;$("targetSearch").oninput=listLibrary;
  $("next").onclick=()=>{if(active+1<route.length){active++;select()}};
  function clearActive(){breadcrumbs=[];captureOrigin();route=[];active=0;routeName="";routeAngle=null;select();for(const id of ["distance","bearing","slope","heightDiff","eta","etaNote"])$(id).textContent="—";$("nextTrack").style.visibility="hidden";$("northPointer").style.visibility=$("secondaryArrow").style.visibility=$("pointer").style.visibility=$("papi").style.visibility="hidden";$("heightDiff").classList.remove("flash");}
  $("clearTarget").onclick=clearActive;
  $("here").onclick=()=>attempt(()=>{if(!state.fix||!freshFix(state.fix))throw Error("Fresh GPS fix required");const name=prompt("Name this captured location (required)","");if(!name||!name.trim()||name.trim().toUpperCase()==="HERE")return;clearForm();fill({name:name.trim(),lat:state.fix.latitude,lon:state.fix.longitude,elevation:Number.isFinite(state.fix.altitude)?Math.round(state.fix.altitude*FT_PER_METRE):null});$("libraryStatus").textContent="Captured. Check details and save new target.";});
  $("importPoints").onchange=async e=>{try{const data=JSON.parse(await e.target.files[0].text());if(!Array.isArray(data)||!data.every(t=>typeof t.name==="string"&&Number.isFinite(t.lat)&&Math.abs(t.lat)<=90&&Number.isFinite(t.lon)&&Math.abs(t.lon)<=180))throw Error("Expected array of name, lat, lon records");points=data;store("tvPoints",JSON.stringify(points));alert(`${points.length} points imported; verify cycle and coordinates.`)}catch(e){alert(e.message)}};
  $("findPoint").onclick=()=>attempt(()=>{const matches=points.filter(t=>t.name.toUpperCase()===$("lookup").value.trim().toUpperCase());if(matches.length!==1)throw Error(matches.length?"Ambiguous identifier; enter coordinates manually":"No matching imported waypoint");fill({...matches[0],elevation:null})});
  $("findWords").onclick=async()=>{try{const words=$("words").value.trim().replace(/^\/\/\//,"");if(!$("wkey").value)throw Error("API key required");const r=await fetch("https://api.what3words.com/v3/convert-to-coordinates?"+new URLSearchParams({words,key:$("wkey").value}));const d=await r.json();if(!r.ok||!d.coordinates)throw Error(d.error?.message||"Lookup failed");if(d.country!=="GB"&&!confirm(`Result country: ${d.country}. Use it?`))return;fill({name:words,lat:d.coordinates.lat,lon:d.coordinates.lng,elevation:null})}catch(e){alert(e.message)}};
  function previewRoute(){const r=saved[$("savedRoutes").value];$("savedPreview").textContent=r?r.map(t=>`${nameOf(t)} (${t.elevation??"?"} ft)`).join(" → ")+` | Final angle: ${savedAngles[$("savedRoutes").value]??"default"}${validAngle(savedAngles[$("savedRoutes").value])?"°":""}`:"No saved route selected";}
  $("savedRoutes").onchange=previewRoute;
  function listSaved(){const old=$("savedRoutes").value;$("savedRoutes").replaceChildren(new Option("Choose a saved route",""),...Object.keys(saved).filter(k=>k===old||k.toLowerCase().includes($("routeSearch").value.toLowerCase())).sort(sortName).map(k=>new Option(k,k)));$("savedRoutes").value=old;previewRoute();}
  let editingRoute=null;
  function closeEditor(){$("routeEditor").hidden=true;editingRoute=null;}
  function openEditor(key){editingRoute=key;const r=key===null?[]:saved[key];$("routeName").value=key??"";$("routeGlide").value=key===null?"":savedAngles[key]??"";for(const [id,t] of [["dest",r.at(-1)],["finalWp",r.at(-2)],["initialWp",r.at(-3)],["wp4",r.at(-4)],["wp5",r.at(-5)]])$(id).value=t?String(addLibrary(t)):"";$("routeEditor").hidden=false;}
  const routeSlots=["wp5","wp4","initialWp","finalWp","dest"];
  function removeRouteSlot(id){
    if($(id).value==="")return;
    const remaining=routeSlots.filter(k=>k!==id).map(k=>$(k).value).filter(v=>v!=="");
    routeSlots.forEach((k,i)=>$(k).value=remaining[i-(routeSlots.length-remaining.length)]??"");
  }
  for(const id of routeSlots)$("remove-"+id).onclick=()=>removeRouteSlot(id);
  $("newRoute").onclick=()=>openEditor(null);
  $("editRoute").onclick=()=>attempt(()=>{const k=$("savedRoutes").value;if(!saved[k])throw Error("Choose a saved route");openEditor(k);});
  $("cancelRoute").onclick=closeEditor;
  $("saveRoute").onclick=()=>attempt(()=>{if($("dest").value==="")throw Error("Choose a destination");const r=["wp5","wp4","initialWp","finalWp","dest"].map(id=>$(id).value).filter(v=>v!=="").map(v=>({...library[Number(v)]}));const k=$("routeName").value.trim()||nameOf(r.at(-1));const glide=readRouteAngle("routeGlide");if(k!==editingRoute&&saved[k]&&!confirm("Replace saved route "+k+"?"))return;if(editingRoute!==null&&editingRoute!==k){delete saved[editingRoute];delete savedAngles[editingRoute];}saved[k]=r;savedAngles[k]=glide;persistLibraries();listSaved();$("savedRoutes").value=k;previewRoute();closeEditor();});
  $("deleteRoute").onclick=()=>attempt(()=>{const k=$("savedRoutes").value;if(!saved[k])throw Error("Choose a saved route");if(!confirm("Delete saved route "+k+"? Any active copy remains until cleared."))return;delete saved[k];delete savedAngles[k];persistLibraries();listSaved();closeEditor();});
  $("recall").onclick=()=>attempt(()=>{const k=$("savedRoutes").value,r=saved[k];if(!r)throw Error("Choose a saved route");breadcrumbs=[];captureOrigin();route=r.map(t=>({...t}));routeName=k;routeAngle=savedAngles[k]??null;active=0;select();});
  let pendingImport=null;
  function compactCoord(raw,limit){const m=raw.match(/^(\d{2,3})(\d{2})(\d{2}(?:\.\d+)?)([NSEW])$/i);if(!m||m[1].length!==(limit===90?2:3))throw Error("Invalid compact coordinate: "+raw);const n=parseCoord(`${m[1]} ${m[2]} ${m[3]}${m[4]}`,limit);if(!Number.isFinite(n))throw Error("Invalid coordinate: "+raw);return trunc5(n);}
  function parseRnp(text) {
    if(text.length>200000)throw Error("Pasted table exceeds 200,000 characters.");
    const input=text.trim().replace(/\u00a0/g," ").replace(/\r\n?/g,"\n").replace(/[–—]/g,"-");
    const targets=[],notes=[];
    const add=(seq,path,name,lat,lon,elevation,last)=>{
      if(Number(seq)!==targets.length+1)throw Error("Non-consecutive sequence at "+seq);
      if(!["IF","TF"].includes(path)){
        if(!last)throw Error(seq+" "+path+": unsupported non-final path terminator");
        notes.push(seq+" "+path+" excluded: unsupported final path terminator");
        return;
      }
      if(!name||name==="-"||!Number.isFinite(lat)||!Number.isFinite(lon))throw Error(seq+": missing or invalid waypoint name or coordinates");
      if(elevation===null)notes.push(seq+" "+name+": altitude unknown");
      targets.push({name,lat,lon,elevation,path,sequence:seq});
    };
    const lines=input.split("\n").filter(line=>line.trim());
    const tabular=lines.filter(line=>/^\s*\d{3}\s*\t/.test(line));
    if(tabular.length&&tabular.length===lines.length){
      tabular.forEach((line,i)=>{
        const [seq,path,name,lat,lon,alt="",...extra]=line.split("\t").map(v=>v.trim());
        if(!/^[A-Z]{2}$/i.test(path??""))throw Error(seq+": missing path terminator");
        if(extra.length)throw Error(seq+": unexpected extra columns");
        const elevation=/^[+-]?\d+(?:\.\d+)?$/.test(alt)&&Number.isFinite(Number(alt))?Number(alt):null;
        if(alt&&alt!=="-"&&elevation===null)notes.push(seq+": unrecognised altitude "+alt);
        add(seq,path.toUpperCase(),name,parseCoord(lat??"",90),parseCoord(lon??"",180),elevation,i===tabular.length-1);
      });
    } else {
      const rows=[...input.matchAll(/(?:^|\s)([A-Z0-9][A-Z0-9-]*)\s+(\d{3})\s+([A-Z]{2})(?=\s|$)/gi)];
      if(!rows.length)throw Error("Expected a copied procedure table or True Vector tab-separated RNP text.");
      rows.forEach((row,i)=>{
        const [, ,seq,rawPath]=row, path=rawPath.toUpperCase(),last=i===rows.length-1;
        if(!["IF","TF"].includes(path)){add(seq,path,null,null,null,null,last);return;}
        const body=input.slice(row.index+row[0].length,rows[i+1]?.index??input.length).trim();
        const compact=body.match(/\b(\d{6}(?:\.\d+)?[NS])\s*[,;]?\s+(\d{7}(?:\.\d+)?[EW])\b/i);
        const spaced=compact?null:body.match(/\b([NS]\s*\d{1,2}(?:[ °º:'′"]+\d+(?:\.\d+)?){0,2}[°'′"]*)\s*[,;]?\s*([EW]\s*\d{1,3}(?:[ °º:'′"]+\d+(?:\.\d+)?){0,2}[°'′"]*)/i);
        const coord=compact??spaced;
        if(!coord)throw Error(seq+": coordinates missing or unrecognised");
        const fields=body.slice(0,coord.index).trim().split(/\s+/),name=fields[0];
        // The original compact layout has a level and a trailing column before coordinates.
        // Ignore position-based levels in other layouts, where the column can be ambiguous.
        const level=compact&&fields.length>=3?fields.at(-2):null;
        const explicit=body.match(/\b(?:ALT(?:ITUDE)?|ELEV(?:ATION)?)\s*[:=]\s*([+-]?\d+(?:\.\d+)?)\s*(?:FT\b|$)/i);
        const raw=explicit?.[1]??level;
        const elevation=raw&&/^[+-]?\d+(?:\.\d+)?$/.test(raw)&&Number.isFinite(Number(raw))?Number(raw):null;
        add(seq,path,name,compact?compactCoord(coord[1],90):parseCoord(coord[1],90),
          compact?compactCoord(coord[2],180):parseCoord(coord[2],180),elevation,last);
      });
    }
    if(!data.validRoute(targets))throw Error("Expected one to five coordinate targets");
    return {targets,notes};
  }
  function invalidateImport() {pendingImport=null;$("rnpSave").disabled=true;$("rnpReview").textContent="";}
  $("rnpText").oninput=$("rnpTitle").oninput=invalidateImport;
  $("rnpPreview").onclick=()=>{invalidateImport();attempt(()=>{const title=$("rnpTitle").value.trim();if(!title)throw Error("Enter route title");const {targets,notes}=parseRnp($("rnpText").value);pendingImport={title,targets};$("rnpReview").textContent=targets.map(t=>`${t.sequence} ${t.path} ${t.name} | ${t.lat}, ${t.lon} | ${t.elevation??"ALTITUDE UNKNOWN"}`).concat(notes,"Verify every coordinate and altitude. Plain text cannot preserve underlining or minimum constraints.").join("\n");$("rnpSave").disabled=false;});};
  $("rnpSave").onclick=()=>attempt(()=>{if(!pendingImport)return;const {title,targets}=pendingImport;if(!confirm("Save experimental route after checking source data?"))return;if(saved[title])throw Error("A route already has this name. Choose a different title.");const glide=readRouteAngle("rnpGlide");targets.forEach(addLibrary);saved[title]=targets;savedAngles[title]=glide;persistLibraries();$("routeSearch").value="";listSaved();$("savedRoutes").value=title;previewRoute();invalidateImport();});
  let wake=null, wakePending=false;
  async function keepAwake(){
    if(state.watchId===null||document.hidden||wakePending)return;
    wakePending=true;
    try{
      if(!wake||wake.released)wake=await navigator.wakeLock.request("screen");
      if(state.watchId===null||document.hidden){await wake.release();return;}
      $("wakeStatus").textContent="Screen wake lock active";
    }catch(_){$("wakeStatus").textContent="Wake lock unavailable; check Auto-Lock settings";}
    finally{wakePending=false;}
  }
  document.addEventListener("visibilitychange",keepAwake);
  function bearingSeparation(a,b){return Math.abs(((a-b+540)%360)-180);}
  let sequenceNear=null;
  function sequence() {
    const old=sequenceFrom, fix=state.fix, target=state.target;
    sequenceFrom=fix;
    if(!target||active+1>=route.length||fix.accuracy>30){sequenceNear=null;return;}
    const current=distanceAndBearing(fix.latitude,fix.longitude,target.lat,target.lon);
    if(!old||old.accuracy>30||fix.timestamp-old.timestamp>=15000){
      sequenceNear=current.metres<=180?{time:fix.timestamp,range:current.metres}:null;
      return;
    }

    const previous=distanceAndBearing(old.latitude,old.longitude,target.lat,target.lon);
    const motion=distanceAndBearing(old.latitude,old.longitude,fix.latitude,fix.longitude);
    const radians=(previous.bearing-motion.bearing)*Math.PI/180;
    const along=previous.metres*Math.cos(radians);
    const crossed=along>0&&along<motion.metres;
    const closest=crossed?Math.abs(previous.metres*Math.sin(radians)):Math.min(previous.metres,current.metres);
    if(sequenceNear&&fix.timestamp-sequenceNear.time>=15000)sequenceNear=null;
    if(closest<=180&&(!sequenceNear||closest<=sequenceNear.range)){
      sequenceNear={time:fix.timestamp,range:closest};
    }
    if(!sequenceNear||!Number.isFinite(state.track))return;

    const uncertainty=Math.max(5,old.accuracy+fix.accuracy);
    const following=route[active+1];
    const next=distanceAndBearing(fix.latitude,fix.longitude,following.lat,following.lon);
    const arrowsAvailable=current.metres<=0.5*NM_METRES&&current.metres>fix.accuracy&&next.metres>fix.accuracy;
    const turnedTowardNext=arrowsAvailable
      ?bearingSeparation(current.bearing,next.bearing)>120&&bearingSeparation(next.bearing,state.track)<90
      :bearingSeparation(current.bearing,state.track)>100;
    const receding=current.metres>sequenceNear.range+uncertainty;
    if(turnedTowardNext&&receding&&motion.metres>uncertainty&&(crossed||current.metres>previous.metres)){
      active++;
      select();
    }
  }

  const vsiSamples=[];
  let vsiRate=null, vsiTime=null;
  function resetVsi(){vsiSamples.length=0;vsiRate=null;vsiTime=null;}
  function updateVsi(fix) {
    const prior=vsiSamples.at(-1);
    if(prior&&fix.timestamp-prior.timestamp>=6000)resetVsi();
    if(!Number.isFinite(fix.altitude)||!Number.isFinite(fix.altitudeAccuracy)||fix.altitudeAccuracy>15){
      resetVsi();
      return;
    }
    vsiSamples.push(fix);
    while(vsiSamples.length>1&&fix.timestamp-vsiSamples[0].timestamp>6000)vsiSamples.shift();
    const first=vsiSamples[0], elapsed=(fix.timestamp-first.timestamp)/1000;
    if(elapsed<2)return;
    const rate=(fix.altitude-first.altitude)*FT_PER_METRE*60/elapsed;
    const weight=vsiTime===null?1:1-Math.exp(-(fix.timestamp-vsiTime)/1800);
    vsiRate=vsiRate===null?rate:vsiRate+(rate-vsiRate)*weight;
    vsiTime=fix.timestamp;
  }
  function onPosition(position) {
    const c=position.coords; const old=state.fix;
    if (!Number.isFinite(c.latitude) || Math.abs(c.latitude)>90 || !Number.isFinite(c.longitude) ||
        Math.abs(c.longitude)>180 || !Number.isFinite(c.accuracy) || c.accuracy<0 ||
        !Number.isFinite(position.timestamp) || Date.now()-position.timestamp>=15000 ||
        position.timestamp>Date.now()+1000 || (old&&position.timestamp<=old.timestamp)) return;
    state.gpsError=false;
    state.fix={latitude:c.latitude,longitude:c.longitude,altitude:Number.isFinite(c.altitude)?c.altitude:null,altitudeAccuracy:Number.isFinite(c.altitudeAccuracy)&&c.altitudeAccuracy>=0?c.altitudeAccuracy:null,accuracy:c.accuracy,timestamp:position.timestamp};
    if(!activationFix&&route.length&&c.accuracy<=30&&Date.now()-state.fix.timestamp<15000)captureOrigin();
    state.speed=Number.isFinite(c.speed)&&c.speed>=0?c.speed:null;state.track=state.speed>=2&&Number.isFinite(c.heading)&&c.accuracy<=30?norm360(c.heading):null;
    if(old&&c.accuracy<=30&&old.accuracy<=30){const d=distanceAndBearing(old.latitude,old.longitude,c.latitude,c.longitude),dt=(state.fix.timestamp-old.timestamp)/1000;if(dt>0&&dt<15&&d.metres>Math.max(10,old.accuracy+c.accuracy)){if(state.speed===null)state.speed=d.metres/dt;if(state.track===null&&state.speed>=2)state.track=d.bearing;}}
    if(route.length&&c.accuracy<=30&&Date.now()-state.fix.timestamp<15000){const last=breadcrumbs.at(-1);if(!last||distanceAndBearing(last.latitude,last.longitude,c.latitude,c.longitude).metres>=Math.max(20,c.accuracy)){breadcrumbs.push({...state.fix});if(breadcrumbs.length>5000)breadcrumbs.shift();}}
    updateVsi(state.fix);
    const priorIndex=active;
    sequence();
    recordFix(priorIndex);
    $("gpsStatus").textContent="GPS FIX RECEIVED";
    $("gpsStatus").style.color="var(--green)";
    if (state.target) render();
    else {
      $("positionAccuracy").textContent=Number.isFinite(c.accuracy)?`Horizontal ±${Math.round(c.accuracy)} m | Vertical ${Number.isFinite(c.altitudeAccuracy)?"±"+Math.round(c.altitudeAccuracy*FT_PER_METRE)+" ft":"unknown"}`:"Unknown";
      $("gpsAltitude").textContent=Number.isFinite(c.altitude)?`${Math.round(c.altitude*FT_PER_METRE)} ft (GPS)`:"Unavailable";
    }
  }

  function suppressGps(reason) {
    state.gpsError = true;
    sequenceFrom = null;
    sequenceNear = null;
    resetVsi();
    profileHint(null);
    resetEta();
    $("distance").dataset.confidence="poor";
    setConfidence("poor",reason);
    for(const id of ["nextTrack","northPointer","secondaryArrow","pointer","papi"]) $(id).style.visibility="hidden";
    $("heightDiff").classList.remove("flash");
    $("gs").textContent="GS — kt";
    for(const id of ["distance","bearing","gpsAltitude","positionAccuracy","slope","heightDiff","eta"]) $(id).textContent="—";
    $("etaNote").textContent=reason;
    if (recording) recording.interrupted = true;
    syncDialIfOpen();
  }
  function onGpsError(error) {
    suppressGps("GPS interrupted");
    state.fix=null;
    const messages={1:"LOCATION PERMISSION DENIED",2:"POSITION UNAVAILABLE",3:"GPS TIMEOUT"};
    $("gpsStatus").textContent=messages[error.code] || "GPS ERROR";
    $("gpsStatus").style.color="var(--red)";
  }

  let watchGeneration=0;
  $("startGps").addEventListener("click", () => {
    if (!("geolocation" in navigator)) { $("gpsStatus").textContent="GPS NOT SUPPORTED"; return; }
    if (state.watchId !== null) return;
    $("gpsStatus").textContent="ACQUIRING GPS…";
    $("gpsStatus").style.color="var(--amber)";
    try {
      const generation=++watchGeneration;
      state.watchId=navigator.geolocation.watchPosition(
        pos=>{if(generation===watchGeneration)onPosition(pos);},
        err=>{if(generation===watchGeneration)onGpsError(err);},{enableHighAccuracy:true,maximumAge:1000,timeout:20000});
    } catch (_) { onGpsError({}); return; }
    keepAwake(); $("startGps").disabled=true; $("stopGps").disabled=false;
  });

  $("stopGps").addEventListener("click", () => {
    watchGeneration++;
    if (state.watchId !== null) navigator.geolocation.clearWatch(state.watchId);
    suppressGps("GPS paused");
    state.watchId=null; if(wake)wake.release().catch(()=>{}); $("wakeStatus").textContent="Screen wake lock released"; state.fix=null; $("heightDiff").classList.remove("flash"); $("nextTrack").style.visibility="hidden";$("northPointer").style.visibility=$("secondaryArrow").style.visibility=$("pointer").style.visibility=$("papi").style.visibility="hidden"; $("distance").dataset.confidence="poor"; setConfidence("poor","GPS paused"); $("gs").textContent="GS — kt"; $("startGps").disabled=false; $("stopGps").disabled=true;
    $("gpsStatus").textContent="GPS PAUSED"; $("gpsStatus").style.color="var(--muted)";
  });

  function settings() {
    return {angle:Number($("angle").value),flash:Number($("flash").value)};
  }
  function readSettings(values = {}) {
    $("angle").value=clampAngle(values.angle)??3.5;
    $("flash").value=Number.isFinite(values.flash)&&values.flash>=0?values.flash:400;
  }
  function hydrateLibraries(values) {
    library=values.targets;
    saved=Object.create(null);
    savedAngles=Object.create(null);
    for(const r of values.routes){saved[r.name]=r.targets;savedAngles[r.name]=r.angle;}
  }
  const legacyTarget=load("trueVectorTarget",null,data.validTarget);
  const activeRoute=load("tvRoute",null,r=>r&&Array.isArray(r.route)&&(r.route.length===0||data.validRoute(r.route)));
  route=activeRoute?.route??(legacyTarget?[legacyTarget]:[]);
  active=Number.isInteger(activeRoute?.active)&&activeRoute.active>=0&&activeRoute.active<route.length?activeRoute.active:0;
  routeName=typeof activeRoute?.routeName==="string"?activeRoute.routeName:"";
  routeAngle=clampAngle(activeRoute?.routeAngle);
  const legacyRoutes=load("tvSaved",{},r=>r&&typeof r==="object"&&!Array.isArray(r));
  const legacyAngles=load("tvRouteAngles",{});
  const legacyTargets=load("tvLibrary",null,Array.isArray);
  let libraryRevision=null;
  try { libraryRevision=localStorage.getItem("tvLibrariesH"); } catch (_) { /* load reports the storage error. */ }
  const snapshot=load("tvLibrariesH",null,v=>{data.validate(v);return v.kind==="backup";});
  hydrateLibraries(snapshot??{
    targets:(legacyTargets??[...route,...Object.values(legacyRoutes).filter(data.validRoute).flat()]).filter(data.validTarget),
    routes:Object.entries(legacyRoutes).filter(([,r])=>data.validRoute(r)).map(([name,targets])=>({name,targets,angle:clampAngle(legacyAngles?.[name])}))
  });
  points=load("tvPoints",[],Array.isArray).filter(data.validTarget);
  readSettings(snapshot?.settings??{angle:load("tv-angle",3.5),flash:load("tv-flash",400)});
  listLibrary();listSaved();select(false);clearForm();
  setInterval(()=>{
    if(state.fix&&!state.gpsError&&!freshFix(state.fix)){
      suppressGps("Stale GPS fix");
      $("gpsStatus").textContent="STALE GPS FIX";
      $("gpsStatus").style.color="var(--red)";
    }
  },1000);
  for(const id of ["angle","flash"]) $(id).onchange=()=>attempt(()=>{
    const previous=load("tvLibrariesH",null)?.settings??{angle:3.5,flash:400};
    if(id==="angle") $(id).value=($(id).value.trim()?confirmAngle($(id).value):3.5)??previous.angle;
    else if(!$(id).value.trim()||!Number.isFinite(Number($(id).value))||Number($(id).value)<0) $(id).value=previous.flash;
    persistLibraries();
    if(state.fix)render();
  });
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
  }
  // Hold-to-view: an orthographic, north-up schematic, not a terrain display.
  const viewButton=$("viewRoute"), viewPanel=$("routeView"), canvas=$("routeCanvas");
  let viewFrame=0, heldPointer=null, heldKey=null, latchTimer=null, latched=false;
  function drawOverview(){
    if(viewPanel.hidden)return;
    $("mapBack").disabled=$("back").disabled;$("mapFwd").disabled=$("next").disabled;
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(w<60||h<160)return;
    const dpr=Math.min(3,window.devicePixelRatio||1);
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
    const c=canvas.getContext("2d"); if(!c)return; c.setTransform(dpr,0,0,dpr,0,0);c.clearRect(0,0,w,h);
    const text=(s,x,y,color="#dce7ef",size=12,align="left")=>{c.font=`${size}px system-ui,sans-serif`;c.fillStyle=color;c.textAlign=align;c.fillText(s,x,y);};
    const line=(a,b,color,width=1,dash=[])=>{c.beginPath();c.setLineDash(dash);c.strokeStyle=color;c.lineWidth=width;c.moveTo(...a);c.lineTo(...b);c.stroke();c.setLineDash([]);};
    text("ROUTE OVERVIEW · NORTH UP",16,30,"#dce7ef",14);
    const dest=route.at(-1);
    if(!dest){text("No active route or target",w/2,h/2,"#dce7ef",16,"center");return;}
    text((routeName||nameOf(dest)).slice(0,40),16,52,"#9cabb6",13);
    const fix=state.fix, fresh=freshFix(fix);
    const datum=Number.isFinite(dest.elevation)?dest.elevation:null;
    const exaggeration=4;
    const point=(lat,lon,alt)=>mapPoint(dest,lat,lon,alt,exaggeration);
    const pts=route.map(t=>point(t.lat,t.lon,t.elevation));
    const phone=fix&&Number.isFinite(fix.latitude)&&Number.isFinite(fix.longitude)?point(fix.latitude,fix.longitude,Number.isFinite(fix.altitude)?fix.altitude*FT_PER_METRE:null):null;
    const cx=w/2,cy=h*.59;
    const left=14,right=w-14,top=Math.min(h*.42,90+route.length*15),bottom=h-64;
    const close=!!(fresh&&phone&&Math.hypot(phone.e,phone.n)<=4*NM_METRES&&pts.slice(active).every(p=>Math.hypot(p.e,p.n)<=4*NM_METRES));
    let scale=(w-28)/(8*NM_METRES);
    const fit=close?[...pts.slice(active),phone]:routeName?pts:phone?[...pts,phone]:pts;
    for(const p of fit){for(const z of [0,p.z??0]){const y=p.n*.55+z;scale=Math.min(scale,(w/2-24)/Math.max(1,Math.abs(p.e)),Math.max(1,y>=0?cy-top-16:bottom-cy-16)/Math.max(1,Math.abs(y)));}}
    scale=Math.max(1e-9,scale);
    const radius=Math.max(10*NM_METRES,...pts.map(p=>Math.hypot(p.e,p.n)),Math.hypot(w/2,Math.max(cy-top,bottom-cy)/.55)/scale);
    const step=([2,4,10,20,50,100,200,500,1000].find(n=>n*NM_METRES*scale>=35)||2000)*NM_METRES;
    const project=(p,ground=false)=>[cx+p.e*scale,cy-(p.n*.55+(ground?0:p.z??0))*scale];
    const inside=p=>{const a=project(p);return a[0]>=left&&a[0]<=right&&a[1]>=top&&a[1]<=bottom&&Math.hypot(p.e,p.n)<=radius;};
    const clipped=p=>{const a=project(p,true),dx=a[0]-cx,dy=a[1]-cy;const k=Math.min(1,radius/Math.max(1,Math.hypot(p.e,p.n)),dx>0?(right-cx)/dx:dx<0?(left-cx)/dx:Infinity,dy>0?(bottom-cy)/dy:dy<0?(top-cy)/dy:Infinity);return {e:p.e*k,n:p.n*k,z:null};};
    c.save();c.beginPath();c.rect(0,top,w,Math.max(0,bottom-top));c.clip();
    for(let r=step;r<=Math.min(radius+.01,step*24);r+=step){c.beginPath();c.ellipse(cx,cy,r*scale,r*scale*.55,0,0,Math.PI*2);c.strokeStyle="#40505e";c.lineWidth=1;c.stroke();text(`${r/NM_METRES} NM`,cx+5,cy-r*scale*.55+12,"#9cabb6",10);}
    line([cx,top],[cx,bottom],"#40505e",1,[3,5]);line([0,cy],[w,cy],"#40505e",1,[3,5]);
    text("N",cx,top+12,"white",12,"center");text("S",cx,bottom-4,"#9cabb6",11,"center");text("W",5,cy-5,"#9cabb6",11);text("E",w-5,cy-5,"#9cabb6",11,"right");
    for(const f of breadcrumbs){const p=point(f.latitude,f.longitude,Number.isFinite(f.altitude)?f.altitude*FT_PER_METRE:null);if(inside(p)){c.beginPath();c.arc(...project(p),2,0,Math.PI*2);c.fillStyle="#b69a38";c.fill();}}
    // Clip each actual segment to the range circle, not merely its endpoints.
    function segment(a,b){const dx=b.e-a.e,dy=b.n-a.n,A=dx*dx+dy*dy,B=2*(a.e*dx+a.n*dy),C=a.e*a.e+a.n*a.n-radius*radius; if(!A)return inside(a)?[a,b]:null;const D=B*B-4*A*C;if(D<0)return null;const lo=Math.max(0,(-B-Math.sqrt(D))/(2*A)),hi=Math.min(1,(-B+Math.sqrt(D))/(2*A));if(lo>hi)return null;return [lo,hi].map(t=>({e:a.e+t*dx,n:a.n+t*dy,z:a.z!==null&&b.z!==null?a.z+t*(b.z-a.z):null}));}
    for(let i=1;i<pts.length;i++){const seg=segment(pts[i-1],pts[i]);if(!seg)continue;const color=i===active?"#ffffff":"#75cbe8";line(project(seg[0],true),project(seg[1],true),color,1.5,[4,4]);if(seg.every(p=>p.z!==null))line(project(seg[0]),project(seg[1]),color,2.5);}
    function edge(p,color){const a=project(clipped(p),true),dx=a[0]-cx,dy=a[1]-cy,ang=Math.atan2(dy,dx);c.beginPath();c.moveTo(a[0]+7*Math.cos(ang),a[1]+7*Math.sin(ang));for(const k of [-1,1])c.lineTo(a[0]-7*Math.cos(ang)+k*5*Math.sin(ang),a[1]-7*Math.sin(ang)-k*5*Math.cos(ang));c.closePath();c.fillStyle=color;c.fill();return a;}
    function marker(p,color,own=false){if(!inside(p))return edge(p,color);const a=project(p),g=project(p,true);if(p.z!==null)line(g,a,color,1,[3,3]);c.beginPath();if(own){c.moveTo(a[0],a[1]-7);c.lineTo(a[0]+7,a[1]);c.lineTo(a[0],a[1]+7);c.lineTo(a[0]-7,a[1]);c.closePath();}else c.arc(...a,5,0,Math.PI*2);c.fillStyle=color;c.fill();return a;}
    pts.forEach((p,i)=>{const color=i===active?"#ffffff":i===pts.length-1?"#75cbe8":"#a9bac6";const a=marker(p,color);text(String(i+1),a[0]+7,a[1]-6,color,11);});
    if(phone){const color=fresh?"#ffdb55":"#f07878",a=marker(phone,color,true);if(!inside(phone)){const label=`YOU ${(Math.hypot(phone.e,phone.n)/NM_METRES).toFixed(1)} NM${fresh?"":" STALE"}`;text(label,Math.max(75,Math.min(w-75,a[0])),Math.max(top+25,Math.min(bottom-12,a[1]+(a[1]<cy?18:-12))),color,12,"center");}else text(fresh?"YOU":"YOU STALE",a[0]+9,a[1]-8,color,11);}
    c.restore();
    pts.forEach((p,i)=>text(`${i+1} ${nameOf(route[i]).slice(0,22)} · ${route[i].elevation??"?"} ft`,16,68+i*15,i===active?"white":"#a9bac6",11));
    text(`Range ${close?"4 NM close-in nominal":((w-28)/scale/NM_METRES/2).toFixed(1)+" NM half-width"} · Vertical ×${exaggeration} · ${datum===null?"destination altitude unknown":"relative to destination"}`,16,h-48,"#9cabb6",11);
    text(!fix?"GPS unavailable — route only":!fresh?"STALE GPS — last known position":`GPS horizontal ±${Number.isFinite(fix.accuracy)?Math.round(fix.accuracy)+" m":"?"} · vertical ${Number.isFinite(fix.altitudeAccuracy)?"±"+Math.round(fix.altitudeAccuracy*FT_PER_METRE)+" ft":"unknown"}`,16,h-30,!fresh?"#f3c66b":"#9cabb6",11);
    text("Unknown heights shown on base plane · no terrain",16,h-12,"#9cabb6",11);
  }
  function viewLoop(){if(viewPanel.hidden)return;drawOverview();viewFrame=requestAnimationFrame(viewLoop);}
  function showView(){viewPanel.hidden=false;viewButton.setAttribute("aria-pressed","true");viewLoop();latchTimer=setTimeout(()=>{latched=true;viewPanel.classList.add("latched");$("mapNav").hidden=false;$("mapLegs").hidden=false;},3000);}
  function hideView(){clearTimeout(latchTimer);latched=false;heldPointer=null;heldKey=null;viewPanel.classList.remove("latched");$("mapNav").hidden=true;$("mapLegs").hidden=true;viewPanel.hidden=true;viewButton.setAttribute("aria-pressed","false");cancelAnimationFrame(viewFrame);}
  function releaseView(){if(!latched)hideView();else{heldPointer=null;heldKey=null;}}
  $("closeView").onclick=hideView;
  viewButton.addEventListener("pointerdown",e=>{if(!e.isPrimary||e.button!==0||!viewPanel.hidden)return;e.preventDefault();heldPointer=e.pointerId;viewButton.setPointerCapture(e.pointerId);showView();});
  viewButton.addEventListener("pointermove",e=>{if(e.pointerId!==heldPointer||latched)return;const r=viewButton.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)hideView();});
  for(const event of ["pointerup","pointercancel","lostpointercapture"])viewButton.addEventListener(event,e=>{if(e.pointerId===heldPointer)releaseView();});
  viewButton.addEventListener("contextmenu",e=>e.preventDefault());
  viewButton.addEventListener("keydown",e=>{if([" ","Enter"].includes(e.key)){e.preventDefault();if(viewPanel.hidden){heldKey=e.key;showView();}}});
  window.addEventListener("keyup",e=>{if(e.key===heldKey)releaseView();});
  window.addEventListener("blur",releaseView);window.addEventListener("pagehide",hideView);document.addEventListener("visibilitychange",()=>{if(document.hidden)releaseView();});

  // Separate experimental dial; no radio navigation signals are received.
  const dialPage=$("dialPage"), dialCanvas=$("dialCanvas");
  let dialTimer=null;
  function deviations(){
    const t=state.target, f=state.fix, prev=route[active-1], final=active===route.length-1;
    const rad=Math.PI/180;
    const fresh=freshFix(f);
    const good=fresh&&Number.isFinite(f.accuracy)&&f.accuracy<=30;
    const q=fresh&&t?distanceAndBearing(f.latitude,f.longitude,t.lat,t.lon):null;
    const origin=prev||activationFix;
    const leg=t&&origin?distanceAndBearing(origin.lat,origin.lon,t.lat,t.lon):null;
    let lateral=null, vertical=null, course=null;
    if(leg&&leg.metres>1)course=leg.bearing;
    if(q&&course!==null){const pos=distanceAndBearing(origin.lat,origin.lon,f.latitude,f.longitude);const along=pos.metres*Math.cos((pos.bearing-course)*rad);const cross=pos.metres*Math.sin((pos.bearing-course)*rad);
      lateral=-Math.atan2(cross,Math.max(1,leg.metres-along))/rad/2.5;
    }
    const fp=profile(f,t,prev,final);
    if(fp)vertical=fp.deviation/(final?0.7:100);
    const verticalGood=!!fp&&!fp.low;
    return {t,f,final,fresh,good,q,lateral,vertical,course,fp,verticalGood};
  }
  function syncDialIfOpen(){if(!$("dialPage").hidden)drawDial();}
  function deviationLabel(amount, positive, negative, unit, digits) {
    const magnitude=Math.abs(amount).toFixed(digits);
    return Number(magnitude)===0?magnitude+unit:(amount<0?negative:positive)+" "+magnitude+unit;
  }
  function mirrorDialPointers(show) {
    for(const [mainId,dialId] of [["northPointer","dialNorthPointer"],["pointer","dialPointer"],
      ["secondaryArrow","dialSecondaryArrow"],["nextTrack","dialNextTrack"]]){
      const source=$(mainId), copy=$(dialId);
      const visible=show&&source.style.visibility==="visible";
      copy.hidden=!visible;
      copy.style.display=visible?"":"none";
      copy.style.visibility=visible?"visible":"hidden";
      copy.style.transform=source.style.transform;
      if(mainId==="nextTrack")copy.textContent=source.textContent;
    }
  }
  function vsiDisplay(rate) {
    if(rate===null)return {reading:"—",angle:-90,alert:false};
    const rounded=Math.round(Math.abs(rate)/10)*10;
    const sign=rounded===0?"":rate<0?"−":"+";
    return {
      reading:sign+String(rounded).padStart(3,"0")+" fpm",
      angle:-90+Math.max(-1000,Math.min(1000,rate))*.09,
      alert:Math.abs(rate)>950
    };
  }
  function drawDial(){
    const {t,f,final,fresh,good,q,lateral,vertical,course,fp,verticalGood}=deviations();
    const color=legColour(final), rad=Math.PI/180;
    $("dialCourse").textContent=course===null?"Course unavailable":String(Math.round(course)%360).padStart(3,"0")+"°T";
    $("dialTarget").textContent=t?nameOf(t):"—";$("dialDistance").textContent=q?fmt(q.metres/NM_METRES)+" NM":"—";
    const gpsAltitudeFeet=fresh&&Number.isFinite(f.altitude)?f.altitude*FT_PER_METRE:null;
    $("dialHeight").textContent=gpsAltitudeFeet!==null&&Number.isFinite(t?.elevation)?Math.round(t.elevation-gpsAltitudeFeet)+" ft":"—";
    $("dialGpsAltitude").textContent=gpsAltitudeFeet===null?"—":Math.round(gpsAltitudeFeet)+" ft";
    mirrorDialPointers(fresh&&!!t);
    const rate=fresh&&vsiTime!==null&&Date.now()-vsiTime<6000?vsiRate:null;
    const {reading,angle,alert}=vsiDisplay(rate);
    $("vsiValue").textContent=reading;
    $("vsiNeedle").style.visibility=rate===null?"hidden":"visible";
    $("vsiNeedle").style.transform="rotate("+angle+"deg)";
    $("vsiNeedle").classList.toggle("vsi-limit",alert);
    $("gpsVsi").setAttribute("aria-label",rate===null?"GPS vertical speed unavailable":"GPS vertical speed "+reading);
    $("dialLeg").textContent=t?(final?"FINAL":"INTERMEDIATE"):"—";
    $("dialLeg").style.color=t?color:"white";
    
    $("dialSpeed").textContent="SOG "+(good&&Number.isFinite(state.speed)?Math.round(state.speed*1.943844):"—")+" kt";
    const rates=[...state.closingRates].sort((a,b)=>a-b), closing=rates.length>=3?rates[Math.floor(rates.length/2)]:null;
    const fpm=verticalGood&&q&&q.metres>Math.max(100,f.accuracy)&&closing>0&&Number.isFinite(t.elevation)?(t.elevation-f.altitude*FT_PER_METRE)*closing*60/q.metres:null;
    $("dialVS").textContent=Number.isFinite(fpm)?((Math.round(fpm/10)*10>0?"+":"")+String(Math.round(fpm/10)*10)+" fpm"):"—";
    $("dialBack").disabled=$("back").disabled;$("dialFwd").disabled=$("next").disabled;
    $("dialFlags").textContent=[!good?"GPS unavailable / low confidence":null,lateral===null?"LOC: course or fresh fix unavailable":Math.abs(lateral)>1?"LOC off scale":null,vertical===null?"GS: profile or fresh altitude unavailable":fp.low?"GS low confidence":Math.abs(vertical)>1?"GS off scale":null].filter(Boolean).join(" · ")||"Experimental deviation · not radio ILS";
    const w=dialCanvas.clientWidth;if(!w)return;const dpr=Math.min(3,devicePixelRatio||1);dialCanvas.width=dialCanvas.height=Math.round(w*dpr);const c=dialCanvas.getContext("2d");if(!c)return;c.scale(w*dpr/400,w*dpr/400);
    const line=(x,y,a,b,col,width=2)=>{c.beginPath();c.moveTo(x,y);c.lineTo(a,b);c.strokeStyle=col;c.lineWidth=width;c.stroke();};
    const circle=(x,y,r,col,fill=true)=>{c.beginPath();c.arc(x,y,r,0,Math.PI*2);if(fill){c.fillStyle=col;c.fill();}else{c.strokeStyle=col;c.lineWidth=2;c.stroke();}};
    const text=(s,x,y,col,size=14,bold=false)=>{c.fillStyle=col;c.font=`${bold?"bold ":""}${size}px system-ui`;c.textAlign="center";c.textBaseline="middle";c.fillText(s,x,y);};
    circle(200,200,194,"#30363c");circle(200,200,148,"#05090d");
    for(let b=0;b<360;b+=5){const a=(b-(course??0))*rad;const x=Math.sin(a),y=-Math.cos(a);line(200+x*151,200+y*151,200+x*(b%30===0?164:157),200+y*(b%30===0?164:157),"#89939c",1);if(b%30===0)text(b===0?"N":String(b/10).padStart(2,"0"),200+x*177,200+y*177,b===0?"white":"#89939c",b===0?18:14,b===0);}
    if(course!==null)text("▲",200,66,color,20);
    for(let j=-2;j<=2;j++){if(j){circle(200+j*37,200,3.5,color);circle(200,200+j*37,3.5,color);}}circle(200,200,9,color,false);text("2.50°",126,215,color,10);text(final?"0.70°":"100′",220,126,color,10);
    // Two marked divisions, plus one unmarked division of needle travel.
    const clamp=v=>Math.max(-1.5,Math.min(1.5,v));
    const lateralDotted=lateral!==null&&(!good||Math.abs(lateral)>1);
    const verticalDotted=vertical!==null&&(fp.low||Math.abs(vertical)>1);
    const x=200+clamp(lateral??0)*74, y=200+clamp(vertical??0)*74;
    if(lateral!==null){c.setLineDash(lateralDotted?[5,5]:[]);line(x,112,x,288,color,4);}
    if(vertical!==null){c.setLineDash(verticalDotted?[5,5]:[]);line(112,y,288,y,color,4);}
    c.setLineDash([]);
    function badge(label, bx, by) {
      c.font="bold 18px system-ui";
      const width=c.measureText(label).width+10;
      bx=Math.max(width/2,Math.min(400-width/2,bx));
      c.fillStyle="#080f16";
      c.fillRect(bx-width/2,by-12,width,24);
      text(label,bx,by,color,18,true);
    }
    if(lateralDotted)badge(deviationLabel(lateral*2.5,"R","L","°",1),x,302);
    if(verticalDotted)badge(deviationLabel(fp.deviation,"Down","Up",final?"°":" ft",final?1:0),343,y);
    if(lateral===null)text("LOC",200,310,"#ffcf78",14);if(vertical===null)text("GS",306,200,"#ffcf78",14);
    text("GPS SIM",200,330,"#89939c",12);
    const hint=profileHint(fp);
    if(fresh&&t){
      const lights=$("papi");if(fp&&lights.style.visibility==="visible"){
        c.save();c.globalAlpha=fp.low?0.65:1;
        const dots=[...lights.querySelectorAll("span:not(.angle-label)")];
        text(lights.querySelector(".angle-label")?.textContent??"",350,325,"white",15);
        dots.forEach((dot,i)=>circle(326+i*16,342,5,dot.style.color));
        if(final)line(319,352,381,352,"#89939c",2);else{text("(",314,342,"#89939c",15);text(")",386,342,"#89939c",15);}c.restore();
        if(hint)text(hint,345,366,"#dce7ef",15,true);
      }
    }
  }
  $("openDial").onclick=()=>{hideView();dialPage.hidden=false;document.body.classList.add("dial-open");drawDial();clearInterval(dialTimer);dialTimer=setInterval(drawDial,250);$("closeDial").focus();};
  $("closeDial").onclick=()=>{clearInterval(dialTimer);dialPage.hidden=true;document.body.classList.remove("dial-open");$("openDial").focus();};
  $("dialBack").onclick=()=>{$("back").click();drawDial();};$("dialFwd").onclick=()=>{$("next").click();drawDial();};

  $("mapDial").onclick=()=>$("openDial").click();
  $("dialMap").onclick=()=>{ $("closeDial").click(); showView(); clearTimeout(latchTimer); latched=true; viewPanel.classList.add("latched"); $("mapNav").hidden=false; $("mapLegs").hidden=false; };
  $("mapBack").onclick=()=>$("back").click(); $("mapFwd").onclick=()=>$("next").click();
  function librarySnapshot() {
    return {
      schema:data.schema, version:data.version, kind:"backup", targets:library,
      routes:Object.entries(saved).map(([name,targets])=>({name,targets,angle:savedAngles[name]??null})),
      settings:settings()
    };
  }
  function writeLibraries(value) {
    let current;
    try { current=localStorage.getItem("tvLibrariesH"); }
    catch (_) { throw Error("Browser storage is unavailable."); }
    if(current!==libraryRevision) throw Error("Another tab changed the library. Export any unsaved work before reloading.");
    const next=JSON.stringify(value);
    if(!store("tvLibrariesH",next))return false;
    libraryRevision=next;
    return true;
  }
  function persistLibraries() {
    if (!writeLibraries(librarySnapshot())) throw Error("Changes are in memory only. Download a backup now.");
  }
  function fileOutput(name, content, mime, sharing, status) {
    const blob = new Blob([content], {type:mime});
    const download = () => {
      const url=URL.createObjectURL(blob), link=document.createElement("a");
      link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
      setTimeout(()=>URL.revokeObjectURL(url),30000);
      $(status).textContent="Download requested.";
    };
    if (!sharing) return download();
    try {
      const files=[new File([blob],name,{type:mime})];
      if (navigator.canShare?.({files})) {
        navigator.share({files}).then(()=>{$(status).textContent="Share completed.";}).catch(error=>{
          $(status).textContent=error.name==="AbortError"?"Share cancelled.":"Sharing failed. Use Download to save the file.";
        });
        return;
      }
    } catch (_) { /* Use the browser download when native sharing is unavailable. */ }
    download();
    $(status).textContent="File sharing unavailable for this format. Download requested.";
  }

  function libraryOutput(sharing) {
    const snapshot=librarySnapshot(), scope=$("exportScope").value, format=$("libraryFormat").value;
    const exportData={...snapshot,kind:scope==="backup"?"backup":scope.startsWith("target")?"targets":"routes"};
    if(scope!=="backup") {
      delete exportData.settings;
      exportData.targets=scope==="target"?[library[chosen()]]:scope==="targets"?library:[];
      exportData.routes=scope==="route"?snapshot.routes.filter(r=>r.name===$("savedRoutes").value):scope==="routes"?snapshot.routes:[];
      if(scope==="route"&&!exportData.routes.length) throw Error("Choose a saved route first");
    }
    let content,mime,extension=format;
    if(format==="csv"){
      if(scope==="backup") throw Error("Use JSON for the settings backup.");
      content=data.libraryCsv(exportData);mime="text/csv";
    } else if(format==="rnp"){
      if(scope!=="route") throw Error("Choose Selected route for RNP-style text.");
      content=exportData.routes[0].targets.map((t,i)=>[
        String(i+1).padStart(3,"0"),t.path??(i?"TF":"IF"),t.name.replace(/[\t\r\n]/g," "),
        t.lat,t.lon,t.elevation??""
      ].join("\t")).join("\n");
      mime="text/plain";extension="txt";
    } else {content=JSON.stringify(exportData,null,2);mime="application/json";}
    fileOutput("true-vector-"+scope+"."+extension,content,mime,sharing,"transferStatus");
  }
  $("downloadLibrary").onclick=()=>attempt(()=>libraryOutput(false));
  $("shareLibrary").onclick=()=>attempt(()=>libraryOutput(true));

  let filePreview=null, previewRequest=0;
  function previewFile(incoming) {
    const existing=librarySnapshot(), merged=data.merge(existing,incoming);
    filePreview={incoming,original:JSON.stringify(existing)};
    $("fileReview").textContent=[
      ...merged.changes,
      ...incoming.targets.map(t=>`Target ${nameOf(t)} | ${t.lat}, ${t.lon} | ${t.elevation??"unknown"} ft`),
      ...incoming.routes.flatMap(r=>[`Route ${r.name} | angle ${r.angle??"default"}`,
        ...r.targets.map((t,i)=>`${i+1}. ${nameOf(t)} | ${t.lat}, ${t.lon} | ${t.elevation??"unknown"} ft`)]),
      incoming.kind==="backup"?`Apply settings: angle ${incoming.settings.angle}°, flash threshold ${incoming.settings.flash} ft`:""
    ].filter(Boolean).join("\n")||"File contains no records.";
    $("commitImport").disabled=false;
  }
  $("libraryFile").onchange=async event=>{
    const request=++previewRequest, file=event.target.files[0];
    event.target.value="";
    filePreview=null;$("commitImport").disabled=true;$("fileReview").textContent="";
    if(!file)return;
    try {
      if(file.size>5*1024*1024) throw Error("Import exceeds 5 MB.");
      const body=await file.text();
      if(request!==previewRequest)return;
      previewFile(/\.csv$/i.test(file.name)?data.parseLibraryCsv(body):data.validate(JSON.parse(body.replace(/^\uFEFF/,""))));
      $("transferStatus").textContent="Review the proposed additions and any settings change.";
    } catch(error) {
      if(request===previewRequest) $("transferStatus").textContent=error.message;
    }
  };
  $("commitImport").onclick=()=>attempt(()=>{
    if(!filePreview)return;
    const existing=librarySnapshot(), {incoming,original}=filePreview;
    if(original!==JSON.stringify(existing)){
      previewFile(incoming);$("transferStatus").textContent="Local data changed. Review the updated preview before applying.";
      return;
    }
    const merged=data.merge(existing,incoming);
    const next={...existing,targets:merged.targets,routes:merged.routes,settings:incoming.kind==="backup"?incoming.settings:existing.settings};
    if(!writeLibraries(next)) throw Error("Import could not be saved. Existing data is intact.");
    hydrateLibraries(next);readSettings(next.settings);listLibrary();listSaved();clearForm();closeEditor();
    filePreview=null;$("commitImport").disabled=true;$("fileReview").textContent="";
    $("transferStatus").textContent="Import saved.";
    if(state.fix)render();
  });

  const trackIndexKey="tvTrackIndexH";
  const maxSamples=18000, chunkSize=60;
  let recording=null;
  const trackMeta=()=>load(trackIndexKey,[],Array.isArray).filter(item=>item&&typeof item.id==="string"&&typeof item.name==="string");
  const chunkKey=(id,index)=>"tvTrackH:"+id+":"+index;
  function updateTrackMeta(meta, replace) {
    const list=trackMeta();
    const index=list.findIndex(t=>t.id===meta.id);
    if(index<0)list.push(meta);
    else if(replace)list[index]=meta;
    return store(trackIndexKey,JSON.stringify(list));
  }
  function updateTrackUI() {
    $("startTrack").disabled=!!recording;$("stopTrack").disabled=!recording;
    for(const id of ["mainRecording","mapRecording","dialRecording"]){
      $(id).hidden=!recording;$(id).textContent=recording?"● REC":"";
    }
    const wanted=$("trackList").value;
    $("trackList").replaceChildren(new Option("Choose a track",""),...trackMeta().map(t=>
      new Option(t.name+(t.endedAt?"":t.id===recording?.meta.id?" · recording":" · interrupted"),t.id)));
    $("trackList").value=wanted;
  }
  function endRecording(reason) {
    if(!recording)return;
    const meta={...recording.meta,endedAt:Date.now(),reason};
    recording=null;
    const saved=updateTrackMeta(meta,true);
    updateTrackUI();
    $("trackStatus").textContent=reason+(saved?"":" Track remains marked interrupted. Previously saved samples can be exported.");
  }
  $("startTrack").onclick=()=>attempt(()=>{
    const name=$("trackName").value.trim();
    if(!name)throw Error("Enter a recording name.");
    if(trackMeta().length>=100)throw Error("Export and delete an older track before starting another.");
    const startedAt=Date.now(),id=globalThis.crypto?.randomUUID?.()??startedAt.toString(36)+"-"+Math.random().toString(36).slice(2);
    const meta={id,name,version:data.version,startedAt,intended:data.copy({name:routeName,targets:route,angle:routeAngle,settings:settings()})};
    if(!updateTrackMeta(meta,false))throw Error("Could not start recording. Browser storage is unavailable or full.");
    recording={meta,count:0,last:null,chunk:[],interrupted:false};
    updateTrackUI();$("trackList").value=id;
    $("trackStatus").textContent="Recording when fresh GPS fixes arrive.";
  });
  $("stopTrack").onclick=()=>endRecording("Recording stopped.");
  function recordFix(priorIndex) {
    if(!recording)return;
    const f=state.fix;
    if(recording.last!==null){
      const elapsed=f.timestamp-recording.last;
      if(elapsed<=0||(elapsed<1000&&priorIndex===active&&!recording.interrupted))return;
      if(elapsed>=15000)recording.interrupted=true;
    }
    const {t,final,good,q,lateral,vertical,course,fp}=deviations();
    const reasons=[];
    if(!good)reasons.push("Horizontal GPS accuracy exceeds 30 m");
    if(!t)reasons.push("No active target");
    if(lateral===null)reasons.push("LOC: course or leg origin unavailable");
    else if(Math.abs(lateral)>1)reasons.push("LOC: off scale");
    if(vertical===null) {
      const previous=route[active-1];
      if(!t) reasons.push("PAPI/GS: no active target");
      else if(!Number.isFinite(f.altitude)) reasons.push("PAPI/GS: phone altitude unavailable");
      else if(!Number.isFinite(t.elevation)) reasons.push("PAPI/GS: active elevation unavailable");
      else if(previous&&!Number.isFinite(previous.elevation)) reasons.push("PAPI/GS: previous elevation unavailable");
      else reasons.push("PAPI/GS: leg too short or fix at or beyond final profile anchor");
    } else {
      if(fp.low)reasons.push("PAPI/GS: combined accuracy exceeds 30 m or vertical accuracy unavailable");
      if(Math.abs(vertical)>1)reasons.push("GS: off scale");
    }
    if(!Number.isFinite(state.track))reasons.push("Track unavailable");
    if(recording.interrupted)reasons.push("GPS interrupted since preceding sample");
    const sample={...f,speed:state.speed,track:state.track,activeIndex:t?active:null,
      activeWaypoint:t?nameOf(t):null,activeTarget:t??null,routeName,final:t?final:null,
      progression:priorIndex===active?null:{from:priorIndex,to:active},
      distanceMetres:q?.metres??null,bearing:q?.bearing??null,course,
      locScale:lateral,gsScale:vertical,profile:fp,reasons,gap:recording.interrupted};
    const index=Math.floor(recording.count/chunkSize);
    const chunk=recording.count%chunkSize===0?[sample]:[...recording.chunk,sample];
    if(!store(chunkKey(recording.meta.id,index),JSON.stringify(chunk))){
      endRecording("Recording stopped because storage is full or unavailable.");return;
    }
    recording.chunk=chunk;recording.last=f.timestamp;recording.count++;recording.interrupted=false;
    if(recording.count>=maxSamples)endRecording("Recording reached its sample limit.");
  }
  function selectedTrack() {
    const meta=trackMeta().find(t=>t.id===$("trackList").value);
    if(!meta)throw Error("Choose a saved track.");
    return meta;
  }
  $("saveTrackName").onclick=()=>attempt(()=>{
    const meta=selectedTrack(),name=$("renameTrack").value.trim();
    if(!name)throw Error("Enter a new name.");
    const renamed={...meta,name};
    if(!updateTrackMeta(renamed,true))throw Error("Could not rename track.");
    if(recording?.meta.id===meta.id)recording.meta=renamed;
    updateTrackUI();$("renameTrack").value="";
  });
  $("deleteTrack").onclick=()=>attempt(()=>{
    const meta=selectedTrack();
    if(meta.id===recording?.meta.id)throw Error("Stop recording before deleting this track.");
    if(!confirm("Delete recorded track "+meta.name+"?"))return;
    for(let index=0;index<maxSamples/chunkSize;index++){
      if(!store(chunkKey(meta.id,index),null))throw Error("Could not remove all track data.");
    }
    if(!store(trackIndexKey,JSON.stringify(trackMeta().filter(t=>t.id!==meta.id))))throw Error("Could not update track list.");
    updateTrackUI();
  });
  function trackOutput(sharing) {
    const meta=selectedTrack(),samples=[];
    for(let index=0;index<maxSamples/chunkSize;index++){
      const chunk=load(chunkKey(meta.id,index),null,Array.isArray);
      if(!chunk)break;
      samples.push(...chunk);
    }
    const track={...meta,status:meta.endedAt?"ended":recording?.meta.id===meta.id?"recording":"interrupted",
      altitudeReference:"Browser GPS metres above WGS84 ellipsoid when available. Intended elevations in entered feet AMSL. No conversion.",samples};
    const format=$("trackFormat").value;
    let body,mime;
    if(format==="kml"){body=data.trackKml(track);mime="application/vnd.google-earth.kml+xml";}
    else if(format==="csv"){
      const columns=["latitude","longitude","altitude","accuracy","altitudeAccuracy","speed","track","activeIndex","activeWaypoint","routeName",
        "distanceMetres","bearing","course","locScale","gsScale"];
      body=data.csv([["version","time_utc",...columns,"profile_angle_deg","reference_ft","delta_ft","reasons"],
        ...samples.map(s=>[meta.version,data.iso(s.timestamp),...columns.map(key=>s[key]),s.profile?.angle,s.profile?.reference,s.profile?.delta,s.reasons.join("; ")])]);
      mime="text/csv";
    } else {body=JSON.stringify(track,null,2);mime="application/json";}
    fileOutput("true-vector-track-"+meta.id+"."+format,body,mime,sharing,"trackStatus");
  }
  $("downloadTrack").onclick=()=>attempt(()=>trackOutput(false));
  $("shareTrack").onclick=()=>attempt(()=>trackOutput(true));
  updateTrackUI();
  $("installHint").textContent = location.protocol === "file:" ? "For GPS and offline installation, publish on HTTPS (e.g. GitHub Pages)." : "Tip: use your browser menu → Add to Home Screen / Install.";
})();