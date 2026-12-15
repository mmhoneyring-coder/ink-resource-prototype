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
  const mainCtx=context({drawImage(){counts.copy++;}});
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
  const documentStub={getElementById:get,querySelector:get,querySelectorAll(){return [];},addEventListener(){},createElement(){return layer;}};
  const timers=new Map();let timerId=0;
  const setTimer=fn=>{const id=++timerId;timers.set(id,fn);return id;};
  const clearTimer=id=>timers.delete(id);
  const bridge=`  return {
    config: CONFIG,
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
    paint() { renderInkLayer({sx:1,sy:1}); },
    pan() { camera.tx += 1; }, resize() { canvas.width += 2; },
    generate(n) { rng = mulberry32(n); return createResources(); },
    anchor() { return starterAnchor(); },
    budget() { return brushRemaining; },
    stamp(p) { return stampBrush(p); },
    inputAllowed: canAcceptBoardInput
  };
})();`;
  check(/\}\)\(\);\s*$/.test(source),"application wrapper changed");
  const api=new Function("document","window","requestAnimationFrame","ResizeObserver","setTimeout","clearTimeout","localStorage",
      "return "+source.replace(/\}\)\(\);\s*$/,bridge))
      (documentStub,{addEventListener(){}},()=>{},undefined,setTimer,clearTimer,{getItem(){return null;},setItem(){}});
  function reference(painted,seeds){
    const all=new Set(painted), seen=new Set(seeds.filter(k=>all.has(k))),queue=[...seen];
    for(let i=0;i<queue.length;i++){
      const [x,y]=queue[i].split(",").map(Number);
      for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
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
  api.init(["0,0"]);api.add("1,1");api.add("2,1");api.refresh();
  check(api.cells().length===1,"diagonal contact must remain disconnected");
  api.add("1,0");api.refresh();check(api.cells().length===4,"bridge must promote all attached ink");
  connections+=2;

  function expect(paint,clear,copy,label){
    check(counts.paint===paint&&counts.clear===clear&&counts.copy===copy,label+" "+JSON.stringify(counts));
  }
  api.init(["0,0"]);api.paint();expect(1,1,1,"initial cache");
  api.paint();expect(1,1,2,"unchanged frame");
  api.add("2,0");api.paint();expect(2,1,3,"incremental cache");
  api.paint();expect(2,1,4,"unchanged incremental frame");
  api.add("1,0");api.refresh();api.paint();expect(5,2,5,"connected color invalidation");
  api.pan();api.paint();expect(8,3,6,"camera invalidation");
  api.resize();api.paint();expect(11,4,7,"size invalidation");
  api.init(["3,3"]);api.paint();expect(12,5,8,"reset invalidation");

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
  return {syntax:"PASS",connectivity:connections,cache:8,resourceSeeds:2000,inputChecks:6,overlapCost:1};
}

const source = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
console.log(JSON.stringify(runRegression(source), null, 2));
