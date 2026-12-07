const {chromium} = require("playwright");
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");

test("Chromium migration, navigation, recording, exports and offline reload", async () => {
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||"/usr/bin/chromium",args:["--no-sandbox"]});
  try {
    const context=await browser.newContext({acceptDownloads:true,viewport:{width:390,height:844},serviceWorkers:"allow"});
    await context.addInitScript(()=>{
      if(!localStorage.getItem("browser-test-setup")){
        localStorage.setItem("browser-test-setup","1");
        localStorage.setItem("tvSaved",JSON.stringify({Practice:[{name:"Start",lat:51,lon:-1,elevation:500},{name:"End",lat:51.01,lon:-1,elevation:100}]}));
        localStorage.setItem("tv-angle","4.1");
        localStorage.setItem("tvPoints","invalid");
      }
      Object.defineProperty(navigator,"geolocation",{value:{
        watchPosition(position,error){window.testGPS=position;window.testGPSError=error;return 1;},clearWatch(){},
      }});
      window.testAlerts=[];
      window.alert=message=>window.testAlerts.push(message);
      window.confirm=()=>true;
    });
    const page=await context.newPage(), errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    const id=name=>page.locator("#"+name);
    await page.goto(process.env.TV_URL||"http://127.0.0.1:8125/");
    await id("savedRoutes").selectOption("Practice");
    await id("recall").click();
    assert.match(await id("targetSummary").innerText(),/Start/);
    assert.equal(await id("targetSummary").evaluate(el=>el.style.color),"rgb(214, 180, 62)");
    assert.equal(await id("routeProgress").locator(".destination-leg").count(),1);
    assert.equal(await id("angle").inputValue(),"4.1");
    assert.match(await id("storageStatus").innerText(),/tvPoints/);
    await page.getByText("Import, export and backup",{exact:true}).click();
    async function download(button){
      const [file]=await Promise.all([page.waitForEvent("download"),id(button).click()]);
      return fs.readFile(await file.path(),"utf8");
    }
    const backup=await download("downloadLibrary");
    const parsed=JSON.parse(backup);
    assert.equal(parsed.routes[0].name,"Practice");
    await id("libraryFile").setInputFiles({name:"backup.json",mimeType:"application/json",buffer:Buffer.from(backup)});
    await id("commitImport").click();
    assert.match(await id("savedRoutes").innerText(),/Practice \(import 2\)/);
    await id("exportScope").selectOption("route");
    await id("libraryFormat").selectOption("rnp");
    const rnp=await download("downloadLibrary");
    await page.getByText("Paste RNP table (experimental)",{exact:true}).click();
    await id("rnpTitle").fill("RNP round trip");
    await id("rnpText").fill(rnp);
    await id("rnpPreview").click();
    assert.match(await id("rnpReview").innerText(),/002 TF End/);
    await id("rnpSave").click();
    assert.match(await id("savedRoutes").innerText(),/RNP round trip/);
    await id("startGps").click();
    await page.getByText("Historic tracks",{exact:true}).click();
    await id("trackName").fill("Ground test & practice");
    await id("startTrack").click();
    assert.equal(await id("mainRecording").innerText(),"● REC");
    await page.evaluate(()=>{
      const now=Date.now();
      const coords={latitude:51,longitude:-1,altitude:200,altitudeAccuracy:4,accuracy:4,speed:4,heading:0};
      window.testGPS({coords,timestamp:now-2000});
      window.testGPSError({code:2});
      window.testGPS({coords:{...coords,latitude:51.001},timestamp:now});
    });
    await id("openDial").click();
    assert.ok(await id("dialRecording").isVisible());
    await id("dialMap").click();
    assert.ok(await id("mapRecording").isVisible());
    for(const height of [844,568]){
      await page.setViewportSize({width:390,height});
      const notice=await id("mapBeta").boundingBox(), back=await id("mapBack").boundingBox();
      assert.ok(notice.y+notice.height<back.y);
    }
    await page.setViewportSize({width:390,height:844});
    await id("closeView").click();
    await id("stopTrack").click();
    const kml=await download("downloadTrack");
    assert.match(kml,/Ground test &amp; practice/);
    assert.ok(await page.evaluate(xml=>!new DOMParser().parseFromString(xml,"application/xml").querySelector("parsererror"),kml));
    await id("trackFormat").selectOption("csv");
    assert.match(await download("downloadTrack"),/GPS interrupted/);
    await id("trackFormat").selectOption("json");
    const record=JSON.parse(await download("downloadTrack"));
    assert.equal(record.samples.length,2);
    assert.equal(record.intended.name,"Practice");
    assert.equal(record.samples[1].gap,true);
    assert.equal(record.version,"4.2d");
    await id("trackName").fill("Interrupted");
    await id("startTrack").click();
    await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
    await context.setOffline(true);
    await page.reload();
    assert.ok(await id("savedRoutes").locator('option[value="RNP round trip"]').count());
    assert.match(await id("trackList").textContent(),/Interrupted · interrupted/);
    assert.deepEqual(errors,[]);
    assert.deepEqual(await page.evaluate(()=>window.testAlerts),[]);
  } finally {
    await browser.close();
  }
});

test("Chromium stale GPS and storage exhaustion preserve the last saved sample", async () => {
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM||"/usr/bin/chromium",args:["--no-sandbox"]});
  try {
    const page=await browser.newPage();
    await page.addInitScript(()=>{
      const fillText=CanvasRenderingContext2D.prototype.fillText;
      window.dialLabels=[];
      CanvasRenderingContext2D.prototype.fillText=function(text,...args){
        if(this.canvas.id==="dialCanvas")window.dialLabels.push({text,color:this.fillStyle});
        return fillText.call(this,text,...args);
      };
      const original=Date.now;
      window.clockOffset=0;
      Date.now=()=>original()+window.clockOffset;
      const setItem=Storage.prototype.setItem;
      Storage.prototype.setItem=function(key,value){
        if(window.blockSamples&&key.startsWith("tvTrackH:"))throw new DOMException("Full","QuotaExceededError");
        setItem.call(this,key,value);
      };
      Object.defineProperty(navigator,"geolocation",{value:{
        watchPosition(callback){window.testGPS=callback;return 1;},clearWatch(){}
      }});
      window.emitFix=()=>{
        window.testGPS({coords:{latitude:51,longitude:0,altitude:75,altitudeAccuracy:3,accuracy:3,speed:3,heading:90},timestamp:Date.now()});
      };
    });
    await page.goto(process.env.TV_URL||"http://127.0.0.1:8125/");
    const id=name=>page.locator("#"+name);
    await id("targetName").fill("Destination");
    await id("latitude").fill("51");
    await id("longitude").fill("0.01");
    await id("targetElevation").fill("100");
    await id("storeTarget").click();
    await id("targetLibrary").selectOption("0");
    await id("useTarget").click();
    await id("startGps").click();
    await page.getByText("Historic tracks",{exact:true}).click();
    await id("trackName").fill("Quota test");
    await id("startTrack").click();
    await page.evaluate(()=>window.emitFix());
    assert.match(await id("bearing").textContent(),/°T/);
    await page.evaluate(()=>{
      window.clockOffset=1000;
      window.testGPS({coords:{latitude:51.001,longitude:.004,altitude:200,altitudeAccuracy:3,accuracy:3,speed:3,heading:90},timestamp:Date.now()});
    });
    assert.ok(await id("pointer").isVisible());
    const rotation=await id("pointer").evaluate(el=>el.style.transform);
    await id("openDial").click();
    assert.equal(await id("dialGpsAltitude").textContent(),"656 ft");
    assert.equal(await id("dialHeight").textContent(),"-556 ft");
    assert.equal(await id("dialSpeed").textContent(),"SOG 6 kt");
    assert.ok(await id("dialPointer").isVisible());
    assert.equal(await id("dialPointer").evaluate(el=>el.style.transform),rotation);
    const labels=await page.evaluate(()=>window.dialLabels);
    assert.ok(labels.some(({text,color})=>/^[LR] \d+\.\d°$/.test(text)&&color==="#ff5555"));
    assert.ok(labels.some(({text,color})=>/^(Up|Down) \d+\.\d°$/.test(text)&&color==="#ff5555"));
    assert.ok(labels.some(({text})=>/^Path: \d+ft$/.test(text)));
    await page.evaluate(()=>{
      window.clockOffset=4000;
      window.testGPS({coords:{latitude:51.001,longitude:.005,altitude:197,altitudeAccuracy:3,accuracy:3,speed:3,heading:90},timestamp:Date.now()});
    });
    await page.waitForFunction(()=>/fpm$/.test(document.getElementById("vsiValue").textContent));
    assert.equal(await id("vsiNeedle").evaluate(el=>el.style.visibility),"visible");
    await page.evaluate(()=>window.clockOffset=20000);
    await page.waitForFunction(()=>document.getElementById("gpsStatus").textContent==="STALE GPS FIX");
    assert.equal(await id("bearing").textContent(),"—");
    assert.equal(await id("dialGpsAltitude").textContent(),"—");
    assert.equal(await id("vsiValue").textContent(),"—");
    await id("closeDial").click();
    await page.evaluate(()=>{window.blockSamples=true;window.emitFix();});
    assert.match(await id("trackStatus").textContent(),/storage is full/);
    assert.ok(await id("mainRecording").isHidden());
    const local=await page.evaluate(()=>{
      const [entry]=JSON.parse(localStorage.getItem("tvTrackIndexH"));
      return {entry,samples:JSON.parse(localStorage.getItem("tvTrackH:"+entry.id+":0"))};
    });
    assert.equal(local.samples.length,3);
    assert.match(local.entry.reason,/storage is full/);
  } finally { await browser.close(); }
});
