/* A.R.T.H.U.R. 極光登入（115/12/11）：AuroraLogin.open({check: async (帳號, 密碼) => true | "錯誤訊息", onDone})
   全螢幕極光＋星塵組卡片；密碼錯 → 紅色風暴＋卡片搖晃；對 → 卡片化成光點、金光洪流，結束後自動移除、停止動畫。 */
(function () {
const CSS = `
#aurora *{box-sizing:border-box}
#aurora{position:fixed;left:0;right:0;top:0;height:max(100%,100lvh);min-height:-webkit-fill-available;z-index:50;background:#05060a;overflow:hidden;overscroll-behavior:none;touch-action:manipulation;font-family:"LXGW WenKai TC",sans-serif;color:#EDE6D6;-webkit-font-smoothing:antialiased;transition:opacity .8s ease}
#aurora.bye{opacity:0;pointer-events:none}
html.au-open,html.au-open body{background:#05060a!important}
html.au-open body>:not(#aurora){visibility:hidden!important}
#aurora #auSky,#aurora #auFx{position:absolute;inset:0;width:100%;height:100%;display:block}
#fx{pointer-events:none}
#aurora .stage{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px 20px env(safe-area-inset-bottom)}
#aurora .card{width:min(360px,100%);padding:26px 24px 22px;border-radius:22px;position:relative;
  background:linear-gradient(160deg,rgba(255,255,255,.07),rgba(255,255,255,.015));
  border:1px solid rgba(208,177,114,.38);
  box-shadow:0 30px 80px -30px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.12);
  backdrop-filter:blur(3px) saturate(150%);-webkit-backdrop-filter:blur(3px) saturate(150%);
  opacity:0;transform:translateY(10px) scale(.98);transition:opacity .9s ease,transform .9s cubic-bezier(.2,.8,.2,1)}
#aurora .card.on{opacity:1;transform:none}
#aurora .card.shake{animation:auShake .5s cubic-bezier(.36,.07,.19,.97)}
#aurora .card.gone{opacity:0;transform:scale(1.04);transition:opacity .35s ease,transform .6s ease}
@keyframes auShake{10%,90%{transform:translateX(-2px)}20%,80%{transform:translateX(4px)}30%,50%,70%{transform:translateX(-8px)}40%,60%{transform:translateX(8px)}}
#aurora .mark{display:flex;align-items:center;gap:12px;margin-bottom:18px}
#aurora .mark i{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;font-style:normal;
  font:600 16px Montserrat,sans-serif;color:#1A1A1A;background:linear-gradient(145deg,#F1D79A,#C9A35A);box-shadow:0 0 24px rgba(240,200,110,.35)}
#aurora .mark small{display:block;font:500 10.5px Montserrat,sans-serif;letter-spacing:.34em;color:#D0B172}
#aurora .mark b{font-weight:400;font-size:20px;letter-spacing:.06em}
#aurora .sub{margin:-8px 0 16px;color:#A89E8A;font-size:13.5px}
#aurora label{display:block;font-size:12.5px;color:#B9AE97;margin:10px 0 5px}
#aurora input{width:100%;font:inherit;font-size:16px;color:#F3EEE2;padding:12px 14px;border-radius:12px;
  background:rgba(10,10,12,.28);border:1px solid rgba(208,177,114,.28);outline:none;transition:border-color .2s,box-shadow .2s}
#aurora input:focus{border-color:rgba(240,205,130,.75);box-shadow:0 0 0 3px rgba(240,205,130,.14)}
#aurora input:-webkit-autofill{-webkit-box-shadow:0 0 0 1000px #17150f inset;-webkit-text-fill-color:#F3EEE2}
#aurora button{width:100%;margin-top:18px;padding:13px;border:0;border-radius:12px;font:inherit;font-size:16px;letter-spacing:.2em;cursor:pointer;
  color:#1A1A1A;background:linear-gradient(90deg,#E2BE72,#F5DFA6,#E2BE72);background-size:200% 100%;animation:auSheen 6s linear infinite}
#aurora button:disabled{opacity:.6;cursor:default}
@keyframes auSheen{to{background-position:-200% 0}}
#aurora .msg{min-height:20px;margin:10px 0 0;font-size:13px;color:#A89E8A;text-align:center}
#aurora .msg.bad{color:#FF8F8F}
#aurora .hello{position:absolute;left:0;right:0;top:40%;text-align:center;pointer-events:none;opacity:0;transform:translateY(12px);transition:opacity 1.2s ease,transform 1.2s ease}
#aurora .hello.on{opacity:1;transform:none}
#aurora .hello small{display:block;font:500 11px Montserrat,sans-serif;letter-spacing:.5em;color:#1A1712;margin-bottom:8px}
#aurora .hello b{font-weight:400;font-size:28px;color:#1A1712;letter-spacing:.08em}
#aurora .demo{position:fixed;left:0;right:0;bottom:calc(10px + env(safe-area-inset-bottom));text-align:center;font-size:12px;color:#6F675A}
@media (prefers-reduced-motion:reduce){#aurora .card,#aurora .hello{transition:none}#aurora button{animation:none}}
`;
const HTML = `<canvas id="auSky"></canvas>
<canvas id="auFx"></canvas>
<div class="stage">
  <form class="card" id="auCard" autocomplete="on">
    <div class="mark"><i>A</i><div><small>A.R.T.H.U.R.</small><b>歡迎回來</b></div></div>
    <p class="sub">葉里克先生，請出示身分，亞瑟才好為您開門。</p>
    <label for="auEm">帳號</label><input id="auEm" type="email" autocomplete="username" placeholder="name@example.com" required>
    <label for="auPw">密碼</label><input id="auPw" type="password" autocomplete="current-password" required>
    <button type="submit" id="auGo">登入</button>
    <p class="msg" id="auMsg"></p>
  </form>
</div>
<div class="hello" id="auHello"><small>ACCESS GRANTED</small><b>歡迎回來，葉里克先生</b></div>

`;
window.AuroraLogin = { open(opts) {
  if (document.getElementById("aurora")) return;
  if (!document.getElementById("auroraCss")) {
    const f = document.createElement("link"); f.rel = "stylesheet"; f.href = "https://fonts.googleapis.com/css2?family=LXGW+WenKai+TC:wght@300;400;700&family=Montserrat:wght@300;500;600&display=swap"; document.head.append(f);
    const s = document.createElement("style"); s.id = "auroraCss"; s.textContent = CSS; document.head.append(s);
  }
  document.documentElement.classList.add("au-open");
  const root = document.createElement("div"); root.id = "aurora"; root.innerHTML = HTML; document.body.append(root);
  // 可換字（115/12/11，日日也用）：mark 圖示字、brand 小標、title、sub、hello 成功時的歡迎詞
  const setT = (sel, v) => { if (v != null) root.querySelector(sel).textContent = v; };
  setT(".mark i", opts.mark); setT(".mark small", opts.brand); setT(".mark b", opts.title); setT(".sub", opts.sub); setT("#auHello b", opts.hello);

const RM = matchMedia("(prefers-reduced-motion: reduce)").matches;
const sky = document.getElementById("auSky"), fx = document.getElementById("auFx");
const card = document.getElementById("auCard"), msg = document.getElementById("auMsg"), hello = document.getElementById("auHello");
let alive = true, lastW = 0, W = 0, H = 0, DPR = Math.min(devicePixelRatio || 1, 2);
const st = { storm: 0, flood: 0, stormT: 0, floodT: 0 };   // 目前值與目標值（平滑追上）

/* ── 天空：WebGL 片段著色器畫極光帘、星空與湖面倒影 ── */
const gl = sky.getContext("webgl", { premultipliedAlpha: false, antialias: false });
const FS = `
precision highp float;
uniform vec2 R; uniform float T, S, F;
float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*n(p);p*=2.03;a*=.5;}return v;}
vec3 aurora(vec2 uv,float t){
  vec3 col=vec3(0.);
  for(int k=0;k<3;k++){
    float fk=float(k);
    float base=.58+fk*.1+.07*sin(uv.x*1.1+t*.12+fk*2.1)+.04*sin(uv.x*2.7-t*.2+fk);  // 帘子下緣，緩慢擺動
    float sway=fbm(vec2(uv.x*1.2+fk*3.1,t*.06+fk))*1.2;
    float x=uv.x*(4.+fk*1.5)+sway*2.5+t*(.04+fk*.015);
    float band=smoothstep(.25,.75,fbm(vec2(uv.x*.9+fk*5.,t*.05)));                   // 一段一段的帘子
    float rays=pow(fbm(vec2(x*3.,t*.3+fk*7.)),3.)*4.;                                    // 垂直光束
    rays*=.6+1.4*S*fbm(vec2(x*7.,t*3.));                                                // 風暴時抖動
    float d=uv.y-base;
    float k2=3.6-fk*.8-S*1.4-F*1.8;
    float body=smoothstep(-.01,.015,d)*exp(-max(d,0.)*k2);
    float edge=exp(-abs(d)*55.);
    float a=(body*rays+edge*(.4+rays))*(band*.85+.15)*(1.25-fk*.3)*(1.+S*.6);
    vec3 lo=mix(vec3(1.,.74,.28),vec3(1.,.22,.2),S);
    vec3 hi=mix(vec3(.2,.7,.55),vec3(.5,.05,.2),S);
    hi=mix(hi,vec3(1.,.82,.5),.4*fk/2.);
    col+=a*mix(lo,hi,clamp(d*3.,0.,1.));
  }
  return col;
}
void main(){
  vec2 uv=gl_FragCoord.xy/R; uv.x*=R.x/R.y;
  float hz=.24;                                   // 湖面水平線
  vec3 bg=mix(vec3(.035,.03,.04),vec3(.01,.012,.022),clamp(uv.y,0.,1.));
  vec3 col=bg;
  if(uv.y>hz){
    vec2 st=floor(gl_FragCoord.xy/1.5);
    float s=step(.9965,h(st))*(.5+.5*sin(T*3.+h(st+3.)*40.));
    col+=vec3(s)*.8*(1.-F*.7);
    col+=aurora(vec2(uv.x,uv.y-hz+.18),T);
  }else{
    float ry=hz+(hz-uv.y)*1.15;                    // 倒影
    float rip=(n(vec2(uv.x*40.,uv.y*120.+T*1.5))-.5)*.012;
    col+=aurora(vec2(uv.x+rip,ry-hz+.18),T)*.42*smoothstep(0.,hz,uv.y);
    col*=.85;
  }
  col=mix(col,vec3(1.,.86,.55)*1.4+col*.5,F*.8);      // 成功：金白洪流
  col=1.-exp(-col*1.25);                                 // 色調壓縮
  gl_FragColor=vec4(col,1.);
}`;
const VS = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
let U = null;
if (gl) {
  const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; };
  const pr = gl.createProgram(); gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,1,1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  U = { R: gl.getUniformLocation(pr, "R"), T: gl.getUniformLocation(pr, "T"), S: gl.getUniformLocation(pr, "S"), F: gl.getUniformLocation(pr, "F") };
}
const SKY_SCALE = .5;   // 天空用半解析度畫，省電

/* ── 前景：山的剪影 + 粒子（星塵組成卡片、成功時卡片化成光點飛散） ── */
const ctx = fx.getContext("2d");
let ridges = [];
function makeRidges() {
  const hz = H * .76;
  ridges = [0, 1, 2].map((k) => {
    const pts = [], n = 5 + k * 2, amp = H * (.09 + (2 - k) * .05);
    for (let i = -1; i <= n + 1; i++) pts.push([W * i / n + (Math.random() - .5) * W / n * .5, hz - amp * (.25 + Math.random() * .75) * (i % 2 ? 1 : .45)]);
    return { pts, shade: [14, 20, 28][k], top: hz - amp };
  });
}
function ridgePath(r, hz, flip) {
  const p = r.pts, Y = (y) => (flip ? hz + (hz - y) * .55 : y);
  ctx.beginPath(); ctx.moveTo(-10, hz); ctx.lineTo(p[0][0], Y(p[0][1]));
  for (let i = 1; i < p.length; i++) {               // 山谷圓、山頭尖
    const [x0, y0] = p[i - 1], [x1, y1] = p[i];
    if (y1 > y0) ctx.quadraticCurveTo(x0 + (x1 - x0) * .55, Y(y1), x1, Y(y1)); else ctx.quadraticCurveTo(x0 + (x1 - x0) * .45, Y(y0), x1, Y(y1));
  }
  ctx.lineTo(W + 10, hz); ctx.closePath();
}
function drawRidges() {
  const hz = H * .76;
  for (let k = ridges.length - 1; k >= 0; k--) {
    const r = ridges[k], glow = st.flood * 90, red = st.storm * 26, s = 6 + k * 3;
    // 山：近乎全黑的剪影，山頂一點極光打的邊光，往下溶進湖面
    const g = ctx.createLinearGradient(0, r.top, 0, hz);
    g.addColorStop(0, `rgb(${s + 8 + glow + red | 0},${s + 6 + glow * .85 | 0},${s + 4 + glow * .5 | 0})`);
    g.addColorStop(1, `rgb(${s * .5 + glow * .3 | 0},${s * .5 + glow * .25 | 0},${s * .6 + glow * .15 | 0})`);
    ctx.fillStyle = g; ridgePath(r, hz, false); ctx.fill();
    // 湖面倒影：同一座山上下顛倒、淡淡的
    ctx.globalAlpha = .55; ctx.fillStyle = `rgb(${s * .4 | 0},${s * .4 | 0},${s * .5 | 0})`; ridgePath(r, hz, true); ctx.fill(); ctx.globalAlpha = 1;
  }
}
let parts = [];
function cardRect() { const r = card.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }
function perimeter(r, t) {                    // t ∈ [0,1) 沿卡片外框的點
  const L = 2 * (r.w + r.h); let d = t * L;
  if (d < r.w) return [r.x + d, r.y]; d -= r.w;
  if (d < r.h) return [r.x + r.w, r.y + d]; d -= r.h;
  if (d < r.w) return [r.x + r.w - d, r.y + r.h]; d -= r.w;
  return [r.x, r.y + r.h - d];
}
function assemble() {                         // 星塵從四面八方飛來，排成卡片外框，然後卡片浮現
  const r = cardRect(), N = W < 500 ? 180 : 260;
  parts = Array.from({ length: N }, (_, i) => {
    const [tx, ty] = perimeter(r, i / N);
    const a = Math.random() * Math.PI * 2, d = Math.max(W, H) * (.5 + Math.random() * .6);
    return { x: W / 2 + Math.cos(a) * d, y: H * .45 + Math.sin(a) * d, tx, ty, t: 0, dl: Math.random() * .3, life: 1, mode: "in", hue: Math.random() };
  });
  setTimeout(() => card.classList.add("on"), RM ? 0 : 550);
}
function burst() {                            // 成功：卡片碎成光點往上飄散
  const r = cardRect();
  parts = Array.from({ length: W < 500 ? 360 : 520 }, () => ({
    x: r.x + Math.random() * r.w, y: r.y + Math.random() * r.h,
    vx: (Math.random() - .5) * 1.6, vy: -(.6 + Math.random() * 2.4), life: 1, mode: "out", hue: Math.random(), s: .6 + Math.random() * 1.6,
  }));
}
function zap() {                              // 失敗：外框閃一圈紅色火花
  const r = cardRect();
  for (let i = 0; i < 120; i++) {
    const [x, y] = perimeter(r, Math.random()), a = Math.random() * Math.PI * 2, v = 1 + Math.random() * 3;
    parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, mode: "zap", hue: 0, s: .8 + Math.random() });
  }
}
const ease = (t) => 1 - Math.pow(1 - t, 3);
function drawParts(dt) {
  ctx.globalCompositeOperation = "lighter";
  for (const p of parts) {
    if (p.mode === "in") {
      p.t = Math.min(1, p.t + dt / .9);
      const k = ease(Math.max(0, (p.t - p.dl) / (1 - p.dl)));
      const x = p.x + (p.tx - p.x) * k, y = p.y + (p.ty - p.y) * k;
      if (k >= 1) p.life -= dt * .9;
      const a = Math.max(0, p.life) * (k < 1 ? .9 : 1);
      ctx.strokeStyle = `rgba(255,${200 + p.hue * 40 | 0},${120 + p.hue * 60 | 0},${a})`;
      ctx.lineWidth = 1.4; ctx.beginPath(); ctx.moveTo(x, y);
      const tail = (1 - k) * 14; ctx.lineTo(x - (p.tx - p.x) / 200 * tail, y - (p.ty - p.y) / 200 * tail); ctx.stroke();
      ctx.fillStyle = `rgba(255,236,190,${a})`; ctx.fillRect(x - 1, y - 1, 2, 2);
    } else {
      p.x += p.vx * dt * 60; p.y += p.vy * dt * 60; p.vy += (p.mode === "out" ? -.02 : .04) * dt * 60; p.vx *= .99;
      p.life -= dt * (p.mode === "out" ? .45 : 1.3);
      const a = Math.max(0, p.life);
      ctx.fillStyle = p.mode === "zap" ? `rgba(255,${80 + p.hue * 60 | 0},90,${a})` : `rgba(255,${215 + p.hue * 40 | 0},${150 + p.hue * 80 | 0},${a})`;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.s, 0, 7); ctx.fill();
    }
  }
  parts = parts.filter((p) => p.life > 0);
  ctx.globalCompositeOperation = "source-over";
}

/* ── 一幀 ── */
let last = performance.now(), t0 = last;
function frame(now) {
  const dt = Math.min(.05, (now - last) / 1000); last = now;
  st.storm += (st.stormT - st.storm) * Math.min(1, dt * 4);
  st.flood += (st.floodT - st.flood) * Math.min(1, dt * 2.2);
  if (gl) { gl.uniform2f(U.R, sky.width, sky.height); gl.uniform1f(U.T, (now - t0) / 1000); gl.uniform1f(U.S, st.storm); gl.uniform1f(U.F, st.flood); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0); ctx.clearRect(0, 0, W, H);
  drawRidges(); drawParts(dt);
  if (alive) requestAnimationFrame(frame);
}
function resize() {
  W = root.clientWidth; H = root.clientHeight;
  sky.width = W * DPR * SKY_SCALE; sky.height = H * DPR * SKY_SCALE; if (gl) gl.viewport(0, 0, sky.width, sky.height);
  fx.width = W * DPR; fx.height = H * DPR; if (W !== lastW || !ridges.length) { lastW = W; makeRidges(); }
}
addEventListener("resize", resize); resize();
function close() { document.documentElement.classList.remove("au-open"); alive = false; removeEventListener("resize", resize); root.remove(); }
if (!gl) sky.style.background = "radial-gradient(120% 70% at 50% 75%,#3a2a0c,#05060a 70%)";
requestAnimationFrame(frame);
assemble();

/* ── 登入：試作版用假驗證（正式版換成 Supabase signInWithPassword） ── */
const check = opts.check;
let busy = false;
card.addEventListener("submit", async (e) => {
  e.preventDefault(); if (busy) return; busy = true;
  const go = document.getElementById("auGo"); go.disabled = true; msg.className = "msg"; msg.textContent = "亞瑟確認中…";
  const res = await Promise.resolve(check(document.getElementById("auEm").value.trim(), document.getElementById("auPw").value)).catch(() => "登入失敗，請再確認一次。");
  const ok = res === true || (res && typeof res === "object" && res.ok);
  if (ok && typeof res === "object" && res.hello) root.querySelector("#auHello b").textContent = res.hello;
  document.getElementById("auPw").value = "";
  if (ok) {
    msg.textContent = ""; st.floodT = 1; burst(); card.classList.add("gone");
    setTimeout(() => hello.classList.add("on"), 900);
    setTimeout(() => { if (opts.onDone) opts.onDone(); document.documentElement.classList.remove("au-open"); root.classList.add("bye"); }, 3300);
    setTimeout(close, 4200);
  } else {
    msg.className = "msg bad"; msg.textContent = typeof res === "string" ? res : "身分不符，請再確認一次。";
    st.stormT = 1; zap(); card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake");
    setTimeout(() => { st.stormT = 0; }, 1400);
    go.disabled = false; busy = false;
  }
});
function reset() { card.classList.remove("gone", "on", "shake"); busy = false; document.getElementById("auGo").disabled = false; assemble(); }

} };
})();
