
(() => {
  const $=s=>document.querySelector(s);
  const filesEl=$('#files'); const analyzeBtn=$('#analyzeBtn'); const viewSel=$('#view'); const postureSel=$('#posture');
  const priceEl=$('#price'); const atrEl=$('#atr'); const state=$('#state'); const logs=$('#logs');
  const snapTbl=$('#snaps'); const tickets=$('#tickets'); const execBox=$('#exec');
  const log=t=>{logs.textContent+=t+"\n"; logs.scrollTop=logs.scrollHeight;};

  // ---- minimal digit OCR (template match) for numbers in highlighted region ----
  function simpleDigitOCR(canvas){
    // This is deliberately tiny & offline. It will only try to read digits, dot and minus.
    // Strategy: downscale region to fixed grid, generate glyphs from system font, nearest pattern match.
    const ctx=canvas.getContext('2d');
    const img=ctx.getImageData(0,0,canvas.width,canvas.height);
    // Binarize
    for(let i=0;i<img.data.length;i+=4){
      const g = (img.data[i]+img.data[i+1]+img.data[i+2])/3;
      const v = g>160?255:0;
      img.data[i]=img.data[i+1]=img.data[i+2]=v; img.data[i+3]=255;
    }
    ctx.putImageData(img,0,0);
    // Project into vertical bands detect characters
    const w=canvas.width,h=canvas.height;
    const col=[...Array(w)].map((_,x)=>{
      let s=0; for(let y=0;y<h;y++){ const d=ctx.getImageData(x,y,1,1).data[0]; if(d===0)s++; }
      return s;
    });
    // split columns with ink into groups
    const chars=[]; let inChar=false, start=0;
    for(let x=0;x<w;x++){
      if(col[x]>0 && !inChar){ inChar=true; start=x; }
      if((col[x]===0 || x===w-1) && inChar){ inChar=false; const end=x; if(end-start>2) chars.push([start,end]); }
    }
    const glyphs = buildGlyphAtlas();
    const readChar = (sub) => {
      const cw=sub.width, ch=sub.height;
      const sctx=sub.getContext('2d');
      const data=sctx.getImageData(0,0,cw,ch).data;
      let best=''; let bestScore=1e9;
      for(const g of glyphs){
        let score=0;
        const dw=g.imgData;
        const W=Math.min(dw.width,cw), H=Math.min(dw.height,ch);
        const gdat=g.ctx.getImageData(0,0,dw.width,dw.height).data;
        for(let y=0;y<H;y++){
          for(let x=0;x<W;x++){
            const i=(y*dw.width+x)*4, j=(y*cw+x)*4;
            const a = gdat[i]<128?1:0;
            const b = data[j]<128?1:0;
            if(a!==b) score++;
          }
        }
        if(score<bestScore){ bestScore=score; best=g.ch; }
      }
      return best;
    };
    let out='';
    for(const [sx,ex] of chars){
      const sub=document.createElement('canvas');
      sub.width=ex-sx+1; sub.height=h;
      sub.getContext('2d').drawImage(canvas,sx,0,sub.width,sub.height,0,0,sub.width,sub.height);
      out += readChar(sub);
    }
    // keep only number like tokens
    out = out.replace(/[^0-9\.\-]/g,'');
    return out;
  }
  function buildGlyphAtlas(){
    const chars='0123456789.-';
    const arr=[];
    for(const ch of chars){
      const c=document.createElement('canvas'); c.width=24; c.height=40;
      const cx=c.getContext('2d'); cx.fillStyle="#fff"; cx.fillRect(0,0,24,40);
      cx.fillStyle="#000"; cx.font='28px Arial'; cx.textBaseline='top'; cx.fillText(ch,2,2);
      arr.push({ch, imgData:c, ctx:cx});
    }
    return arr;
  }
  async function tryOCR(img){
    // Heuristic: crop a bottom strip likely containing indicators values (last panel).
    const cvs=document.createElement('canvas'); const ctx=cvs.getContext('2d');
    const tmp=new Image(); tmp.src=img; await tmp.decode();
    cvs.width=tmp.width; cvs.height=tmp.height;
    ctx.drawImage(tmp,0,0);
    // Crop right-bottom region (indicators area often there). You can adjust slider in UI later.
    const w=cvs.width, h=cvs.height;
    const cropH=Math.round(h*0.18), cropY=h-cropH, cropX=Math.round(w*0.62), cropW=Math.round(w*0.36);
    const sub=document.createElement('canvas'); sub.width=cropW; sub.height=cropH;
    sub.getContext('2d').drawImage(cvs,cropX,cropY,cropW,cropH,0,0,cropW,cropH);
    const guess = simpleDigitOCR(sub);
    return guess;
  }

  function aggregate(px, atr, indicators){
    const anchor = isFinite(px)?px:3335.69;
    const A = isFinite(atr)?atr:14.0;
    // Day bias from indicators (very simple blend)
    let bias='SHORT';
    if(indicators && indicators.rsi && indicators.rsi<35) bias='LONG';
    if(indicators && indicators.macd && indicators.macd>0) bias = (bias==='LONG'?'LONG':'SHORT');
    const score = 60 + (bias==='LONG'?2:-1);
    const P = 40 + (indicators && indicators.rsi? Math.min(20, Math.abs(50-indicators.rsi)):0);
    return {anchor, atr:A, db:bias, score, P};
  }
  function decideDir(dayBias, mode){
    if(mode==='breakout'||mode==='continuation') return dayBias;
    if(mode==='reversion') return dayBias==='LONG'?'SHORT':'LONG';
    return dayBias;
  }
  function mkTicket(anchor,atr,dayBias,posture,range,label,mode,baseScore,baseP){
    const dir = decideDir(dayBias, mode);
    const mult= posture==='aggr'?1.25: posture==='safe'?0.8:1.0;
    const a=(atr||10)*mult;
    const score = Math.max(30, Math.min(95, Math.round(baseScore + (mode==='breakout'?+6:mode==='reversion'?-4:0))));
    const P = Math.max(10, Math.min(90, Math.round(baseP + (mode==='breakout'?+5:mode==='reversion'?-3:0))));
    let base = anchor + (dir==='LONG'? +0.06 : -0.06);
    base += (Math.random()-0.5)*0.15;
    const band = Math.max(0.02, Math.min(0.30, (atr||10)*0.038*mult));
    const entryA=(base-band).toFixed(2), entryB=(base+band).toFixed(2);
    const side= dir==='LONG'?'BUY':'SELL';
    const k1 = mode==='reversion'?0.55:0.8, k2=mode==='reversion'?1.1:1.55, k3=mode==='reversion'?1.6:2.1, ks=mode==='breakout'?1.0:0.85;
    const tp1=(dir==='LONG'? base+k1*a : base-k1*a).toFixed(2);
    const tp2=(dir==='LONG'? base+k2*a : base-k2*a).toFixed(2);
    const tp3=(dir==='LONG'? base+k3*a : base-k3*a).toFixed(2);
    const sl =(dir==='LONG'? base-ks*a : base+ks*a).toFixed(2);
    return {range,label,dir,side,entry:`${entryA} – ${entryB}`,tp1,tp2,tp3,sl,score,P,mode};
  }
  function execTimes(range, mode){
    const [a,b]=range.split('–').map(x=>x.trim());
    const toMin=t=>{const [H,M]=t.split(':').map(Number); return H*60+M;};
    const s=toMin(a), e=toMin(b);
    const times=[];
    if(mode==='breakout'){ times.push(s+5, s+20); }
    else if(mode==='continuation'){ times.push(Math.round((s+e)/2)); }
    else { times.push(e-10); }
    const toHHMM=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
    return times.map(toHHMM);
  }
  function render(agg){
    // snapshots
    snapTbl.innerHTML = `<tr><th>From</th><th>Anchor</th><th>ATR</th><th>Bias</th><th>Score</th></tr>
      <tr><td><span class="badge">Manual/OCR</span></td><td>${agg.anchor.toFixed(2)}</td><td>${agg.atr.toFixed(2)}</td><td>${agg.db}</td><td>${agg.score}</td></tr>`;
    // schedule
    const posture=postureSel.value;
    const schedule=[
      ['00:00–02:00','Asia Early','continuation'],
      ['02:00–04:00','Asia Mid','continuation'],
      ['04:00–06:00','Asia Late','continuation'],
      ['06:00–08:00','Pre‑London','reversion'],
      ['08:00–10:00','London Open','breakout'],
      ['10:00–12:00','London Mid','continuation'],
      ['12:00–13:00','EU Lunch','reversion'],
      ['13:00–15:00','US Pre‑data','continuation'],
      ['15:00–16:00','US Data','breakout'],
      ['16:00–17:00','London Close','reversion'],
      ['17:00–19:00','US Mid','continuation'],
      ['19:00–21:00','US Late','continuation'],
      ['21:00–23:00','Asia Pre‑open','reversion'],
      ['23:00–00:00','Roll','reversion']
    ];
    const wantExec=(viewSel.value==='exec');
    execBox.classList.toggle('hidden', !wantExec);
    tickets.classList.toggle('hidden', wantExec);
    if(!wantExec){
      tickets.innerHTML='';
      for(const [range,label,mode] of schedule){
        const t=mkTicket(agg.anchor, agg.atr, agg.db, posture, range, label, mode, agg.score, agg.P);
        const el=document.createElement('div'); el.className='card';
        el.innerHTML = `
        <div class="row"><div class="time">${t.range} → <span class="dir ${t.dir==='LONG'?'long':'short'}">${t.dir}</span></div>
          <div class="pill">${t.label} • Score ${t.score} • P≈${t.P}%</div></div>
        <div class="order ${t.side==='BUY'?'buy':'sell'}">${t.side}</div>
        <div class="entry">Entry: ${t.entry}</div>
        <div class="tp">TP1: ${t.tp1} • TP2: ${t.tp2} • TP3: ${t.tp3}</div>
        <div class="stop">Stop: ${t.sl}</div>`;
        tickets.appendChild(el);
      }
    }else{
      execBox.innerHTML='<table class="table"><thead><tr><th>Time</th><th>Window</th><th>Action</th><th>Entry</th><th>Targets</th><th>Stop</th></tr></thead><tbody id="tb"></tbody></table>';
      const tb=$('#tb'); let out='';
      for(const [range,label,mode] of schedule){
        const t=mkTicket(agg.anchor, agg.atr, agg.db, posture, range, label, mode, agg.score, agg.P);
        for(const time of execTimes(range, mode)){
          out += `<tr><td>${time}</td><td>${label}</td><td class="${t.side==='BUY'?'buy':'sell'}">${t.side}</td>
          <td>${t.entry}</td><td>TP1 ${t.tp1} • TP2 ${t.tp2} • TP3 ${t.tp3}</td><td class="sell">SL ${t.sl}</td></tr>`;
        }
      }
      tb.innerHTML=out;
    }
  }

  async function run(){
    state.textContent='Analyzing…';
    try{
      let px=parseFloat(priceEl.value||''); let atr=parseFloat(atrEl.value||'');
      let indicators={};
      // If screenshots provided, try a small OCR pass to guess a number (e.g., RSI or price). Non-blocking.
      const files = filesEl.files||[];
      if(files.length){
        const imgURL = URL.createObjectURL(files[0]);
        const guess = await tryOCR(imgURL);
        log('OCR guess (digits only): '+guess);
        // Try to recover something useful
        const m = guess.match(/(\d{3,4}\.\d{2})/);
        if(!isFinite(px) && m){ px = parseFloat(m[1]); log('Anchor price from OCR: '+px); }
        const r = guess.match(/(RSI)?(\d{2}\.\d{2})/i);
        if(r){ indicators.rsi = parseFloat(r[2]); log('RSI guess from OCR: '+indicators.rsi); }
      }
      if(!isFinite(px)) px = 3335.69;
      if(!isFinite(atr)) atr = 14.0;
      const agg = aggregate(px, atr, indicators);
      render(agg);
      state.textContent='Done';
      log('Schedule ready. Source: '+(filesEl.files?.length?'Screenshots + Manual':'Manual only'));
    }catch(e){ state.textContent='Error'; log('Error '+(e?.message||e)); }
  }

  analyzeBtn.addEventListener('click', run);
  viewSel.addEventListener('change', run);
  run();
  if('serviceWorker' in navigator){ window.addEventListener('load', ()=>navigator.serviceWorker.register('./sw.js')); }
})();
