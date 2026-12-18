// Run from any working directory: node runner/integration-regression.mjs
// Uses the actual app.js in this branch with a minimal DOM/canvas stub.
// It tests behavior and cache invalidation, not real browser pixels or speed.
import { readFileSync } from 'node:fs';

function runRegression(source) {
  const check=(condition,message)=>{if(!condition)throw new Error(message);};
  new Function(source);
  const counts={paint:0,clear:0,copy:0};
  const bounds={left:0,top:0,width:420,height:780,right:420,bottom:780};
  function context(overrides={}) {return new Proxy(overrides,{get(o,k){return k in o?o[k]:(()=>{});}});}
  const cacheCtx=context({fillRect(){counts.paint++;},clearRect(){counts.clear++;}});
  const mainCtx=context({drawImage(){counts.copy++;},createRadialGradient(){return {addColorStop(){}};}});
  function element(id) {
    const listeners=new Map();
    return {id,hidden:true,style:{},classList:{add(){},remove(){},toggle(){}},
      width:420,height:780,clientWidth:420,clientHeight:780,
      addEventListener(name,fn){listeners.set(name,fn);},
      emit(name,event){listeners.get(name)?.(event);},
      setAttribute(){},focus(){},setPointerCapture(){},getBoundingClientRect(){return bounds;},
      getContext(){return mainCtx;}};
  }
  const elements=new Map();
  const get=id=>{if(!elements.has(id))elements.set(id,element(id));return elements.get(id);};
  const layer={width:0,height:0,getContext(){return cacheCtx;}};
  let layerCreated=false;
  const documentStub={getElementById:get,querySelector:get,querySelectorAll(){return [];},addEventListener(){},createElement:()=>{ if (!layerCreated) {layerCreated=true;return layer;} return {width:300,height:150,getContext(){return context();}}; }};
  const timers=new Map();let timerId=0;
  const setTimer=fn=>{const id=++timerId;timers.set(id,fn);return id;};
  const clearTimer=id=>timers.delete(id);
  const storage = new Map();
  let denyStorage = false;
  const storageStub = {
    getItem(k) { if(denyStorage) throw new Error('storage blocked'); return storage.get(k) ?? null; },
    setItem(k,v) { if(denyStorage) throw new Error('storage blocked'); storage.set(k,v); }
  };
  const bridge=`  return {
    config: CONFIG,
    scoreKey: HIGH_SCORE_KEY, ruleVersion: RULE_VERSION,
    scores: readHighScores,
    record(points,owned,n) {
      score=points; resources=Array.from({length:owned},()=>({owned:true})); seed=n;
      recordHighScore();
    },
    diagonalResource() {
      resources=[{x:40,y:40,radius:16,value:120,owned:false}];
      for(let y=24;y<=56;y++) for(let x=24;x<=56;x++)
        if((x-40)**2+(y-40)**2<=256) addInkCell(key(x,y));
      refreshConnected(); updateResources();
      return {owned:resources[0].owned,score};
    },
    init(seeds=[]) {
      ink = new Set(); connected = new Set(); starterInk = new Set(seeds);
      pendingConnection = []; inkPaintQueue = []; inkLayerDirty = true;
      resources = []; score = 0; round = 1; phase = 'brush'; penSize = 'thin';
      brushRemaining = CONFIG.brushAreaPerTurn; drawing = null; pendingSplash = null;
      pointers.clear(); gesture = null; gameOver = false; feedback = null;
      camera.tx = 0; camera.ty = 0; camera.zoom = 1; canvas.width = 420; canvas.height = 780;
      for (const k of seeds) addInkCell(k);
      refreshConnected();
    },
    add: addInkCell, refresh: refreshConnected,
    cells() { return [...connected].sort(); }, painted() { return [...ink]; },
    paint() { renderInkLayer({sx:1,sy:1,worldW:420,worldH:780}); },
    layerSize() {return [inkLayer.width,inkLayer.height];},
    pan() { camera.tx += 1; }, resize() { canvas.width += 2; },
    generate(n) { rng = mulberry32(n); return createResources(); },
    anchor() { return starterAnchor(); },
    budget() { return brushRemaining; },
    stamp(p) { return stampBrush(p); },
    markerReach(n) {
      rng = mulberry32(n);
      resources = createResources();
      createStarterPuddle(); refreshConnected();
      const x = Math.floor(CONFIG.cols / 2);
      const ys = [...starterInk].map(parseKey).filter(p => p.x === x).map(p => p.y);
      const top = Math.min(...ys);
      const before = ink.size;
      const bottom = [...starterInk].filter(k=>k.endsWith(','+(CONFIG.rows-1)));
      const seen = new Set(bottom), queue = [...bottom];
      for(let i=0;i<queue.length;i++){
        const {x,y}=parseKey(queue[i]);
        for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
          const k=key(x+dx,y+dy);
          if(starterInk.has(k)&&!seen.has(k)){seen.add(k);queue.push(k);}
        }
      }
      const starterArea=starterInk.size, starterConnected=seen.size;
      drawing = {last:{x,y:top},moved:false};
      extendBrush({x,y:0});
      const end = Math.min(...[...connected].map(parseKey).filter(p => p.x === x).map(p => p.y));
      return {reach:top-end,spent:ink.size-before,round,phase,starterArea,starterConnected};
    },
    inputAllowed: canAcceptBoardInput,
    splash(n,x,y) { rng = mulberry32(n); ink = new Set(); return generateSplashInk(x,y); },
    sample:generateSample,
    selectedKind(n) { rng=mulberry32(n); return [0,1,3][randInt(0,2)]; }
  };
})();`;
  check(/\}\)\(\);\s*$/.test(source),"application wrapper changed");
  const api=new Function("document","window","requestAnimationFrame","ResizeObserver","setTimeout","clearTimeout","localStorage",
      "return "+source.replace(/\}\)\(\);\s*$/,bridge))
      (documentStub,{addEventListener(){}},()=>{},undefined,setTimer,clearTimer,storageStub);
  function reference(painted,seeds){
    const all=new Set(painted), seen=new Set(seeds.filter(k=>all.has(k))),queue=[...seen];
    for(let i=0;i<queue.length;i++){
      const [x,y]=queue[i].split(",").map(Number);
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]){
        const k=(x+dx)+","+(y+dy);
        if(all.has(k)&&!seen.has(k)){seen.add(k);queue.push(k);}
      }
    }
    return [...seen].sort();
  }
  let rng=123456789;
  function random(n){rng^=rng<<13;rng^=rng>>>17;rng^=rng<<5;return (rng>>>0)%n;}
  let connections=0;
  for(let seed=0;seed<80;seed++){
    const seeds=["9,19","10,19"];
    api.init(seeds);
    for(let batch=0;batch<24;batch++){
      for(let i=0;i<40;i++)api.add(random(20)+","+random(20));
      api.refresh();
      check(JSON.stringify(api.cells())===JSON.stringify(reference(api.painted(),seeds)),
        "connectivity mismatch "+seed+"/"+batch);
      connections++;
    }
  }
  api.init(["0,0"]);api.add("2,2");api.add("3,2");api.refresh();
  check(api.cells().length===1,"gap must remain disconnected");
  api.add("1,1");api.refresh();check(api.cells().length===4,"diagonal bridge must promote all attached ink");
  api.init(["10,10"]);
  for(const k of ["9,9","9,11","11,9","11,11"])api.add(k);
  api.refresh();check(api.cells().length===5,"all four diagonal directions must connect");
  api.init(["23,39"]); const diagonal=api.diagonalResource();
  check(diagonal.owned&&diagonal.score===120,"diagonal contact must permit resource acquisition");
  connections+=4;

  function expect(paint,clear,copy,label){
    check(counts.paint===paint&&counts.clear===clear&&counts.copy===copy,label+" "+JSON.stringify(counts));
  }
  api.init(["0,0"]);api.paint();expect(1,1,1,"initial cache");
  api.paint();expect(1,1,2,"unchanged frame");
  api.add("2,0");api.paint();expect(2,1,3,"incremental cache");
  api.paint();expect(2,1,4,"unchanged incremental frame");
  api.add("1,0");api.refresh();api.paint();expect(5,2,5,"connected color invalidation");
  api.pan();api.paint();expect(5,2,6,"camera reuses native cache");
  api.resize();api.paint();expect(5,2,7,"size reuses native cache");
  api.init(["3,3"]);api.paint();expect(6,3,8,"reset invalidation");
  check(api.layerSize().join(",")==="420,780","native cache dimensions must be fixed");

  const c=api.config, home=api.anchor();
  check(c.cols===420 && c.rows===780 && c.rows/3===260,"fixed board dimensions and equal thirds");
  for(let seed=0;seed<2000;seed++){
    const a=api.generate(seed);
    check(a.length===14&&new Set(a.map(r=>r.value)).size===14,"resource count/unique scores "+seed);
    check([0,1,2].every((band)=>a.filter(r=>r.band===band).length===[6,5,3][band]),"band count "+seed);
    for(let i=0;i<a.length;i++){
      const r=a[i],margin=r.radius+16;
      check(r.x>=margin&&r.x<=c.cols-margin&&r.y>=r.band*c.rows/3+margin&&r.y<=(r.band+1)*c.rows/3-margin,"band bounds "+seed);
      check(Math.hypot(r.x-home.x,r.y-home.y)>=c.resources.minHomeDistance+r.radius,"starter exclusion "+seed);
      for(let j=0;j<i;j++){
        const p=a[j];
        check(Math.hypot(p.x-r.x,p.y-r.y)>=p.radius+r.radius+c.resources.minGap,"resource overlap "+seed);
      }
    }
  }

  // The current generator uses the approved A/B/D masks, so test their
  // area normalization and full-mask bounds in place of the old retry helper.
  let shapeCases=0;
  const shapeAreas=[];
  for(const kind of [0,1,3])for(let i=0;i<12;i++){
    const sample=api.sample(kind,i*101+13);
    check(sample.count>=8800&&sample.count<=9600&&sample.edge===0,"mask area/bounds "+kind+"/"+i);
    shapeAreas.push(sample.count);shapeCases++;
  }
  const kinds=new Set();
  for(let seed=0;seed<32;seed++)kinds.add(api.selectedKind(seed));
  check([...kinds].sort().join(",")==="0,1,3","A/B/D selection");
  let splashCases=0;
  for(const [x,y] of [[210,390],[10,390],[10,10]]){
    for(let seed=0;seed<32;seed++){
      const a=api.splash(seed,x,y),b=api.splash(seed,x,y);
      check(a.size>0 && JSON.stringify([...a])===JSON.stringify([...b]),"splash determinism "+seed);
      for(const k of a){
        const [cx,cy]=k.split(',').map(Number);
        check(cx>=0&&cx<c.cols&&cy>=0&&cy<c.rows,"splash cell outside board");
      }
      if(x===210&&y===390)check(a.size>=8800&&a.size<=9600,"center splash area "+seed);
      splashCases++;
    }
  }

  const board=get("board"),overlay=get("turnOverlay"),start=get("startScreen");
  function event(x,y,id=1,button=0){return {clientX:x,clientY:y,pointerId:id,pointerType:"mouse",button,preventDefault(){}};}
  api.init();
  start.hidden=false;check(!api.inputAllowed(),"START blocks board input");start.hidden=true;
  overlay.hidden=false;board.emit("pointerdown",event(20,20));board.emit("pointerup",event(50,20));
  check(api.painted().length===0,"overlay must block painting");overlay.hidden=true;
  api.init();board.emit("pointerdown",event(20,20,1,2));board.emit("pointerup",event(50,20,1,2));
  check(api.painted().length===0,"secondary mouse button must not paint");
  api.init();board.emit("pointerdown",event(20,20));board.emit("pointerup",event(50,20));
  check(api.painted().includes("50,20")&&api.budget()<c.brushAreaPerTurn,"pointerup terminal segment lost");
  api.init();board.emit("pointerdown",event(20,20));board.emit("pointercancel",event(50,20));board.emit("pointerup",event(50,20));
  check(api.painted().length===0,"cancel must not paint unreported final segment");
  api.init();board.emit("pointerdown",event(20,20));board.emit("lostpointercapture",event(50,20));board.emit("pointerup",event(50,20));
  check(api.painted().length===0,"lost capture must clear pointer");
  api.init();const first=api.stamp({x:60,y:60});const again=api.stamp({x:60,y:60});
  check(first>0&&again===0,"overlapping ink must cost nothing");
  check(c.brushAreaPerTurn===3400 && c.brushRadii.thin===6 && c.brushRadii.wide===12,"marker budget and radii");
  const reaches=[],starterAreas=[];
  for(let seed=0;seed<64;seed++){
    api.init();const r=api.markerReach(seed);
    check(r.spent===3400 && r.round===2 && r.phase==='splash',"marker depletion/refill "+seed);
    check(r.starterArea>=5900&&r.starterArea<=6100&&r.starterConnected===r.starterArea,"starter area / bottom connectivity "+seed);
    reaches.push(r.reach);starterAreas.push(r.starterArea);
  }
  reaches.sort((a,b)=>a-b);
  const markerReach={min:reaches[0],median:(reaches[31]+reaches[32])/2,max:reaches[63]};
  check(Math.abs(markerReach.median-260)<=20,"marker median should be about one band");
  // Keep historical leaderboards byte-for-byte, and record only the current rules.
  const oldGit='[{"score":9999,"owned":14,"date":"2026-09-05T00:00:00.000Z"}]';
  const oldDrive='[{"score":9998,"owned":13,"date":"2026/9/26","seed":42}]';
  storage.set('inkResource.bestRuns.v1',oldGit);
  storage.set('inkResourceRecoveryBest3',oldDrive);
  const previousIntegration='[{"score":9997,"ruleVersion":"integration-1"}]';
  storage.set('inkResource.bestRuns.integration-1',previousIntegration);
  check(api.scores().length===0,"old rules must not enter the new leaderboard");
  api.record(300,2,1);api.record(500,3,2);api.record(500,4,0);api.record(200,1,3);
  const best=api.scores();
  check(best.length===3&&best.map(r=>r.seed).join(',')==='0,2,1',"score and count order, limit, seed zero");
  check(best.every(r=>r.ruleVersion===api.ruleVersion&&Number.isFinite(Date.parse(r.date))),"score version and timestamp");
  check(storage.get('inkResource.bestRuns.v1')===oldGit&&storage.get('inkResourceRecoveryBest3')===oldDrive&&storage.get('inkResource.bestRuns.integration-1')===previousIntegration,"legacy scores must not change");
  storage.set(api.scoreKey,JSON.stringify([...best,{...best[0],ruleVersion:'old',score:99999},{score:null}]));
  check(api.scores().length===3&&api.scores()[0].score===500,"reject invalid/version-mismatched records");
  storage.set(api.scoreKey,'not json');check(api.scores().length===0,"malformed score storage");
  denyStorage=true;api.record(800,5,42);check(api.scores().length===0,"blocked storage must not throw");denyStorage=false;
  return {highScoreChecks:7,markerCases:64,markerReach,syntax:"PASS",connectivity:connections,cache:8,resourceSeeds:2000,inputChecks:6,overlapCost:1,splashCases,shapeCases,shapeArea:{min:Math.min(...shapeAreas),max:Math.max(...shapeAreas)},starterCases:starterAreas.length,starterArea:{min:Math.min(...starterAreas),max:Math.max(...starterAreas)}};
}

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
console.log(JSON.stringify(runRegression(source), null, 2));
