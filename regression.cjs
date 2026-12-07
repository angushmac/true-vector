const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const data = require("../data.js");

const target = {name:"=A, \"point\"\nSecond line",lat:51.123456789,lon:-1.9988776655,elevation:null};
const route = {name:"Route",angle:3.5,targets:[target,{...target,name:"End",elevation:10,path:"TF",sequence:"002"}]};
const backup = {schema:data.schema,kind:"backup",targets:[target],routes:[route],settings:{angle:3.5,flash:400}};

test("JSON preserves precision, null altitude and route metadata",()=>{
  assert.deepEqual(data.validate(JSON.parse(JSON.stringify(backup))),backup);
});
test("CSV preserves order, quotes, newlines, coordinates and missing elevations",()=>{
  const csv=data.libraryCsv(backup);
  assert.match(csv,/'=A/);
  assert.deepEqual(data.parseLibraryCsv(csv).targets,[target]);
  assert.deepEqual(data.parseLibraryCsv(csv).routes,[route]);
  assert.throws(()=>data.parseLibraryCsv(csv.replace("51.123456789","")));
  assert.throws(()=>data.readCsv('"unclosed'));
});
test("Backup and import validation reject bad coordinates, settings and route structure",()=>{
  assert.throws(()=>data.validate({...backup,settings:{angle:3.5,flash:-1}}));
  assert.throws(()=>data.validate({...backup,targets:[{...target,lon:181}]}));
  assert.throws(()=>data.validate({...backup,routes:[{...route,targets:[]}]}));
  assert.throws(()=>data.validate({...backup,routes:[route,route]}));
});
test("Merge keeps route conflicts and supports names that are Object properties",()=>{
  const prototypeName={...route,name:"__proto__"};
  const existing={...backup,routes:[route,prototypeName]};
  const merged=data.merge(existing,existing);
  assert.deepEqual(merged.routes.map(r=>r.name),["Route","__proto__","Route (import 2)","__proto__ (import 2)"]);
  assert.deepEqual(merged.targets,[target]);
  assert.deepEqual(data.merge(existing,{targets:[{...target,lon:0}],routes:[]}).targets.length,2);
});
test("KML encodes timestamps, XML names, gap segments and altitude modes",()=>{
  const sample={latitude:51,longitude:0,altitude:123,timestamp:1000};
  const kml=data.trackKml({name:"A & B",intended:{targets:route.targets},
    samples:[sample,{...sample,timestamp:2000},{...sample,timestamp:3000,gap:true,altitude:null}]});
  for(const term of ["A &amp; B","<gx:Track>","1970-01-01T00:00:02.000Z","<TimeStamp>","clampToGround","<gx:coord>0 51 123</gx:coord>"])
    assert.ok(kml.includes(term),term);
});

// Expose functions from the shipped script in an isolated DOM stub.
const code=fs.readFileSync(path.join(__dirname,"../app.js"),"utf8");
const source=code.replace(/\}\)\(\);\s*$/,"globalThis.testApi={distanceAndBearing,destinationWhites,profile,deviations,mapPoint,profileHint,vsiDisplay,parseRnp,state,onPosition,onGpsError,setRoute:(r,i=0)=>{route=r;active=i;select(false);},active:()=>active};})();");
const elements=new Map();
const element=id=>{
  if(!elements.has(id))elements.set(id,{value:id==="angle"?"3.5":"",hidden:true,dataset:{},style:{},classList:{add(){},remove(){},toggle(){}},
    addEventListener(){},replaceChildren(){},setAttribute(){},append(){}});
  return elements.get(id);
};
let now=100000;
const sandbox={TrueVectorData:data,Date:{now:()=>now},document:{getElementById:element,addEventListener(){},createElement:()=>element(Symbol()),createTextNode(){},},
  window:{addEventListener(){}},localStorage:{getItem:()=>null,setItem(){},removeItem(){}},location:{protocol:"http:"},
  navigator:{},Option:function(){},setInterval(){},setTimeout(){},alert(){},console};
vm.runInNewContext(source,sandbox);
const api=sandbox.testApi;
test("Numerical range and bearing, including dateline and antipode",()=>{
  assert.ok(Math.abs(api.distanceAndBearing(0,179.5,0,-179.5).metres-111195.0802)<.01);
  assert.equal(api.distanceAndBearing(0,179.5,0,-179.5).bearing,90);
  assert.ok(Number.isFinite(api.distanceAndBearing(44,4,-44,-176).metres));
});
test("PAPI angular boundaries at 10 and 30 arcminutes",()=>{
  const result=[-31,-30,-11,-10,0,10,11,30,31].map(minutes=>api.destinationWhites(minutes/60));
  assert.deepEqual(result,[0,1,1,2,2,2,3,3,4]);
});
test("Centred final profile, shared GS deviation, and stale suppression",()=>{
  const destination={name:"End",lat:0,lon:.01,elevation:0};
  api.setRoute([destination]);
  const range=api.distanceAndBearing(0,0,0,.01).metres;
  api.state.fix={latitude:0,longitude:0,altitude:range*Math.tan(3.5*Math.PI/180),altitudeAccuracy:3,accuracy:4,timestamp:now};
  const fp=api.profile(api.state.fix,destination,null,true);
  assert.ok(Math.abs(fp.deviation)<1e-10);
  assert.equal(api.deviations().vertical,fp.deviation/.7);
  const previous=api.state.fix;
  assert.equal(api.profile({...previous,altitudeAccuracy:null},destination,null,true).low,true);
  now+=15000;
  assert.equal(api.deviations().vertical,null);
  api.state.fix=null;
});
test("Localiser sign and north-up MAP agree with shared geodesy",()=>{
  const origin={name:"Start",lat:0,lon:0,elevation:500};
  const destination={name:"End",lat:0,lon:.02,elevation:100};
  api.setRoute([origin,destination],1);
  api.state.gpsError=false;
  api.state.fix={latitude:.001,longitude:.01,altitude:100,altitudeAccuracy:3,accuracy:4,timestamp:now};
  const nav=api.deviations();
  assert.equal(nav.course,90);
  assert.ok(nav.lateral>0);
  const map=api.mapPoint(destination,.001,.01,400,4);
  assert.ok(map.e<0&&map.n>0);
  assert.ok(Math.abs(Math.hypot(map.e,map.n)-api.distanceAndBearing(.001,.01,0,.02).metres)<1e-6);
  assert.ok(Math.abs(map.z-365.76)<.001);
  assert.equal(api.mapPoint(destination,0,0,null,4).z,null);
  api.state.fix=null;
});
test("Sequencing advances on a fresh close pass and holds across an interrupted fix",()=>{
  const points=[{name:"WP",lat:0,lon:0,elevation:100},{name:"End",lat:0,lon:.1,elevation:0}];
  const send=longitude=>api.onPosition({coords:{latitude:0,longitude,altitude:50,altitudeAccuracy:3,accuracy:4,speed:30,heading:90},timestamp:now+=1000});
  api.setRoute(points);send(-.0003);send(.0006);assert.equal(api.active(),1);
  api.setRoute(points);send(-.0003);api.onGpsError({code:2});send(.0006);assert.equal(api.active(),0);
  assert.equal(api.deviations().fresh,true);
  api.onGpsError({code:3});assert.equal(api.deviations().vertical,null);
});
test("Sequencing detects a waypoint crossed between fixes and holds for a distant turn",()=>{
  const points=[{name:"WP",lat:0,lon:0,elevation:100},{name:"End",lat:0,lon:.1,elevation:0}];
  const send=(latitude,longitude,heading=90)=>api.onPosition({coords:{latitude,longitude,altitude:50,
    altitudeAccuracy:3,accuracy:4,speed:30,heading},timestamp:now+=1000});
  api.setRoute(points);send(0,-.002);send(0,.002);assert.equal(api.active(),1);
  api.setRoute(points);send(.003,-.002);send(.003,.002);assert.equal(api.active(),0);
  api.setRoute(points);send(0,-.002);send(0,.002,270);assert.equal(api.active(),0);
  send(0,.003);assert.equal(api.active(),1);
  api.onGpsError({code:3});
});
test("Waypoint arrows need more than 120 degrees of separation after a close pass",()=>{
  const start={name:"WP",lat:0,lon:0,elevation:100};
  const send=longitude=>api.onPosition({coords:{latitude:0,longitude,altitude:50,
    altitudeAccuracy:3,accuracy:4,speed:30,heading:90},timestamp:now+=1000});
  api.setRoute([start,{...start,name:"Shallow split",lat:.002,lon:0}]);
  send(-.001);send(.001);assert.equal(api.active(),0);
  api.setRoute([start,{...start,name:"Wide split",lat:.001,lon:.01}]);
  send(-.001);send(.001);assert.equal(api.active(),1);
  api.onGpsError({code:3});
});
test("Profile hint refreshes every 2.5 seconds and clears on low confidence",()=>{
  api.profileHint(null);
  assert.equal(api.profileHint({reference:952},0),"Path: 950ft");
  assert.equal(api.profileHint({reference:881},2499),"Path: 950ft");
  assert.equal(api.profileHint({reference:881},2500),"Path: 880ft");
  assert.equal(api.profileHint({reference:870,low:true},2501),"");
});
test("RNP-style round trip and explicit unsupported or unknown inputs",()=>{
  const parsed=api.parseRnp("001\tIF\tSTART\t51.123456789\t-1\t\n002\tTF\tEND\t51.2\t-1.2\t-5\n003\tHM\tMISSED");
  assert.equal(parsed.targets[0].lat,51.123456789);
  assert.equal(parsed.targets[0].elevation,null);
  assert.equal(parsed.targets[1].elevation,-5);
  assert.match(parsed.notes[1],/HM excluded/);
  assert.throws(()=>api.parseRnp("001\tRF\tSTART\t51\t-1\t0\n002\tTF\tEND\t51\t-1\t0"),/unsupported non-final/);
  assert.throws(()=>api.parseRnp("001\tIF\tSTART\t\t-1\t0"),/coordinates/);
  assert.equal(api.parseRnp("RNP 001 IF START 1200 - 510000N 0010000W").targets[0].elevation,1200);
});


test("VSI aligns to the 500 fpm ticks and flashes only beyond 950 fpm",()=>{
  assert.equal(api.vsiDisplay(0).reading,"000 fpm");
  assert.equal(api.vsiDisplay(500).angle,-45);
  assert.equal(api.vsiDisplay(-500).angle,-135);
  for(const rate of [-950,950])assert.equal(api.vsiDisplay(rate).alert,false);
  for(const rate of [-951,951])assert.equal(api.vsiDisplay(rate).alert,true);
  assert.equal(api.vsiDisplay(null).alert,false);
});
