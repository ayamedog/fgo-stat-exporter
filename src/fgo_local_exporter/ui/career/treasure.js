"use strict";
window.CareerTreasure = (() => {
  // 三张原图的箱座位于左下。银箱内外盖上下对调，木箱的开口也较窄。
  const boxes = [
    {key:"gold", title:"金素材", outerY:0, innerY:0, innerX:0,
      plate:[[60,374],[90,380],[90,400],[60,396]], tint:"#ffdf89"},
    {key:"silver", title:"银素材", outerY:142, innerY:-142, innerX:0,
      plate:[[59,373],[94,380],[93,400],[81,403],[89,411],[77,422],[59,411],[66,400],[59,395]], tint:"#d7efff"},
    {key:"bronze", title:"铜素材", outerY:0, innerY:0, innerX:2,
      plate:[[55,374],[93,381],[92,401],[76,409],[55,400]], tint:"#ffd098"}
  ];
  const atlas = new Map(), mounted = new Set();
  const src = document.currentScript?.src || document.baseURI;
  const cdnBase = (document.querySelector('meta[name="fgo-career-cdn"]')?.content || "").replace(/\/+$/, "");
  // The atlas uses additive black. A transparent canvas over a DOM background needs
  // alpha as well, or a rotating black rectangle is visible behind the star.
  function emission(sheet){
    const w=sheet.naturalWidth,h=sheet.naturalHeight;
    if(!w||!h)return sheet;
    const layer=document.createElement("canvas");
    layer.width=w;layer.height=h;
    const ctx=layer.getContext("2d");
    if(!ctx?.getImageData)return sheet;
    ctx.drawImage(sheet,0,0);
    const pixels=ctx.getImageData(0,0,w,h), d=pixels.data;
    for(let k=0;k<d.length;k+=4){
      const peak=Math.max(d[k],d[k+1],d[k+2]);
      // 光柱与星芒紧挨在图集上。只羽化光柱上沿和两侧，防止三个矩形在暗墙上相接。
      let fade=1;
      if(w===512&&h===512){
        const x=k/4%w,y=Math.floor(k/4/w);
        if(x<260&&y<240)fade=smooth(clamp((y-2)/102))*smooth(clamp((Math.min(x,259-x)-1)/32));
      }
      d[k+3]=Math.round(d[k+3]*peak/255*fade);
      if(!peak)continue;
      for(let j=k;j<k+3;j++)d[j]=Math.round(d[j]*255/peak);
    }
    ctx.putImageData(pixels,0,0);
    return layer;
  }
  let warming;
  function prepare(){
    if (warming) return warming;
    const keys=[...boxes.map(b=>b.key),"light"];
    warming=Promise.all(keys.map(key=>new Promise(resolve=>{
      const sheet=new Image();
      function ready(){
        let readySheet=sheet;
        if(key==="light"){
          try{readySheet=emission(sheet);}catch{ /* 绘图读取不可用时仍可开箱。 */ }
        }
        atlas.set(key,readySheet);
        resolve();
        for(const redraw of mounted) redraw();
      }
      sheet.onload=()=>{
        if (typeof sheet.decode==="function") sheet.decode().then(ready,()=>resolve());
        else ready();
      };
      sheet.onerror=()=>resolve();
      sheet.crossOrigin = "anonymous";
      sheet.src = cdnBase ? `${cdnBase}/treasure-${key}.webp` : new URL("treasure-"+key+".webp",src).href;
    }))).then(()=>{});
    return warming;
  }
  const emptyMessage="还没查到这类素材用了多少";
  const pi = Math.PI, tau = pi*2, stop = pi*114/180;
  const clamp = t => Math.min(1,Math.max(0,t));
  const phase = (t,start,end) => clamp((t-start)/(end-start));
  const smooth = t => t*t*(3-2*t);
  const ease = (t,start,end) => smooth(phase(t,start,end));
  const mix = (a,b,t) => a+(b-a)*t;
  const lerp = (a,b,t) => [mix(a[0],b[0],t),mix(a[1],b[1],t)];
  const num = value => value.toLocaleString("zh-CN");
  const font = '"PingFang SC","Microsoft YaHei",system-ui,sans-serif';
  const titleFont = '"STKaiti","KaiTi","Kaiti SC","Songti SC","STSong","SimSun",serif';
  const face = [[108,340],[248,364],[155,393],[9,364]];
  const leftArc = [[263,311],[265,292],[270,275],[278,259],[288,246],[300,236],[313,231],[328,230]];
  const rightArc = [[410,341],[411,323],[416,302],[424,284],[434,269],[446,257],[458,251],
    [470,249],[481,254],[491,264],[498,278],[502,295],[503,311]];
  const insideArc = [[466,392],[473,399],[480,410],[486,423],[489,437],[488,451],[484,465],
    [477,479],[468,491],[458,500],[448,505],[435,506],[422,505]];
  function path(c,ps){
    c.beginPath();
    c.moveTo(...ps[0]);
    for (let i=1;i<ps.length;i++) c.lineTo(...ps[i]);
    c.closePath();
  }
  function patch(c,sheet,points,move){
    c.save();
    if (move) move();
    path(c,points);
    c.clip();
    c.drawImage(sheet,0,0);
    c.restore();
  }
  function glow(c,x,y,w,h,color){
    if (w<=0 || h<=0) return;
    c.save(); c.translate(x,y); c.scale(w,h);
    const g=c.createRadialGradient(0,0,0,0,0,1);
    g.addColorStop(0,color); g.addColorStop(1,"transparent");
    c.fillStyle=g; c.fillRect(-1,-1,2,2);
    c.restore();
  }
  function shine(c,x,y,w,power,turn=0){
    const light=atlas.get("light");
    if (!light || power<=0 || w<=0) return;
    c.save(); c.translate(x,y); c.rotate(turn);
    c.globalAlpha*=clamp(power);
    c.globalCompositeOperation="lighter";
    c.drawImage(light,263,0,122,125,-w/2,-w/2,w,w);
    c.restore();
  }

  // 将原贴图上的三点映射到投影后的三点。只外扩不足一个像素以封住三角缝。
  function triangle(c,sheet,[s,u,v],[p,q,r]){
    const x=u[0]-s[0], y=u[1]-s[1], a=v[0]-s[0], b=v[1]-s[1], det=x*b-y*a;
    const X=q[0]-p[0], Y=q[1]-p[1], A=r[0]-p[0], B=r[1]-p[1];
    if (Math.abs(det)<.01 || Math.abs(X*B-Y*A)<.1) return;
    const xx=(X*b-A*y)/det, xy=(Y*b-B*y)/det, yx=(x*A-X*a)/det, yy=(x*B-Y*a)/det;
    const cx=(p[0]+q[0]+r[0])/3, cy=(p[1]+q[1]+r[1])/3;
    c.save();
    path(c,[p,q,r].map(([x,y])=>{
      const d=Math.max(1,Math.hypot(x-cx,y-cy));
      return [x+.85*(x-cx)/d,y+.85*(y-cy)/d];
    }));
    c.clip();
    c.transform(xx,xy,yx,yy,p[0]-xx*s[0]-yx*s[1],p[1]-xy*s[0]-yy*s[1]);
    c.drawImage(sheet,0,0);
    c.restore();
  }
  function quad(c,sheet,uv,pts){
    triangle(c,sheet,[uv[0],uv[1],uv[2]],[pts[0],pts[1],pts[2]]);
    triangle(c,sheet,[uv[0],uv[2],uv[3]],[pts[0],pts[2],pts[3]]);
  }
  // 箱口的后沿是固定铰链。圆拱各截面沿前后方向和高度旋转，再用箱座的四角投影。
  // 左右边的深度向量不同，保留了原画的近大远小。
  function lid(c,sheet,box,angle,hook){
    const sin=Math.sin(angle), cos=Math.cos(angle);
    function arc(right){
      const [x,y]=face[right?1:0], [fx,fy]=face[right?2:3];
      return rightArc.map((_,i)=>{
        const q=pi*i/12, z=(1+Math.cos(q))/2, h=.608*Math.sin(q);
        const depth=z*cos-h*sin, high=z*sin+h*cos;
        return [x+(fx-x)*depth+2*high,y+(fy-y)*depth-111*high];
      });
    }
    const L=arc(false), R=arc(true);
    const outer=([x,y])=>[x,y+box.outerY], inner=([x,y])=>[x+box.innerX,y+box.innerY];
    const outside=rightArc.map(outer), inside=insideArc.map(inner);
    // 端板始终有实体厚度。它与拱顶共用十二段棱线，旋转时没有正反图跳帧。
    function endCap(uv){
      for(let i=1;i<12;i++){
        triangle(c,sheet,[uv[0],uv[i],uv[i+1]],[R[0],R[i],R[i+1]]);
      }
    }
    const turn=ease(angle,1.04,1.68);
    if (turn<1) endCap(outside);
    if (turn>0) {
      c.save(); c.globalAlpha*=turn;
      endCap(inside);
      c.restore();
    }
    const front=leftArc.map(outer);
    for (let i=front.length-2;i>=0;i--) {
      const normal=(R[i][0]-L[i][0])*(L[i+1][1]-L[i][1])-
        (R[i][1]-L[i][1])*(L[i+1][0]-L[i][0]);
      if (normal>=0) continue;
      quad(c,sheet,[front[i],outside[i],outside[i+1],front[i+1]],[L[i],R[i],R[i+1],L[i+1]]);
    }
    const anchor=lerp(L[0],R[0],.44);
    // 金箱的下垂锁扣是原图上的独立轮廓。脱扣后随盖前缘摆动，翻至背面时被内衬遮住。
    if (box.key==="gold" && angle<.91) {
      patch(c,sheet,[[304,320],[352,330],[352,371],[304,371]],()=>{
        c.translate(...anchor); c.rotate(hook+angle*.62); c.translate(-328,-324);
        c.globalAlpha*=1-ease(angle,.54,.91);
      });
    }
    // 箱盖底面越过视线才露出。沿边框保留一段实体铆边，内侧背光随开度减弱。
    const across=R[0][0]-L[0][0], rise=R[0][1]-L[0][1];
    const depth=((L[12][1]-L[0][1])*across-(L[12][0]-L[0][0])*rise)/across;
    if(depth>0){
      const uv=[[326,374],[466,392],[422,505],[284,480]].map(inner);
      const dst=[L[0],R[0],R[12],L[12]];
      quad(c,sheet,uv,dst);
      c.save(); path(c,dst); c.clip();
      const shade=c.createLinearGradient(L[0][0],L[0][1],L[12][0],L[12][1]);
      shade.addColorStop(0,"rgba(3,7,20,.34)");
      shade.addColorStop(.52,"rgba(15,8,18,.04)");
      shade.addColorStop(1,"rgba(255,173,60,.44)");
      c.fillStyle=shade; c.fillRect(0,190,340,220);
      c.restore();
    }
    return anchor;
  }

  function rumble(t){
    // 三次冲击，每次着地都有短促的反向回弹。
    let x=0,y=0,tilt=0,latch=0;
    for(const [start,length,sign] of [[.32,.29,-1],[.62,.235,1],[.865,.235,-1]]){
      const u=phase(t,start,start+length);
      if(u===0 || u===1) continue;
      const beat=Math.sin(pi*u), force=beat*Math.sin(3*pi*u)*sign;
      x+=11*force; y-=12*beat*beat; tilt+=.087*force; latch+=.26*beat*Math.sin(5*pi*u);
    }
    return {x,y,tilt,latch};
  }
  function swing(t){
    if (t<1.12) return 0;
    const f=phase(t,1.12,1.73);
    if (f<1) return stop*(1.078*(1-Math.pow(1-f*f,3)));
    const dt=t-1.73;
    return stop*(1+.078*Math.cos(dt*23)*Math.exp(-dt*9));
  }
  function openingLight(c,t,angle,reduced){
    if (angle<.06) return;
    const light=atlas.get("light"), open=clamp(angle/stop);
    const flash=reduced?0:Math.exp(-Math.pow((t-1.69)/.18,2));
    const power=reduced ? .49 : .49+.06*Math.sin(t*4)+.48*flash;
    c.save(); c.globalCompositeOperation="lighter"; c.globalAlpha*=open;
    // 让光束下缘停在箱口内侧，不能盖住前壁、锁孔和把手。
    path(c,[[-160,-300],[456,-300],[456,295],face[1],face[2],face[3],[-160,320]]);
    c.clip();
    glow(c,129,358,118,58,"rgba(255,143,18,.76)");
    if (light) {
      c.save(); c.translate(129,365); c.globalAlpha*=power;
      const h=190+138*flash;
      c.drawImage(light,1,1,258,239,-174,-h,348,h+16);
      c.restore();
    }
    glow(c,126,336,130,114,"rgba(255,178,65,.38)");
    c.restore();
    if (!reduced) {
      shine(c,127,357,185*flash,flash,.68+t);
      for(let j=0;j<26;j++){
        const age=(j*.61803399+t*.69)%1;
        const x=128+(18+66*age)*Math.sin(j*7.3+t*.9)+37*Math.cos(j*21);
        const y=359-(70+150*(j%9)/8)*age;
        shine(c,x,y,(8+j%7*2)*Math.sin(pi*age),open*.79,t+j);
      }
    }
  }
  function chest(c,box,x,y,scale,t,reduced,close=0,lights){
    const sheet=atlas.get(box.key);
    if (!sheet) return;
    const motion=!reduced && t>0;
    const angle=reduced?(t>=1.46?stop:0):swing(t)*(1-close);
    const beat=motion?rumble(t):{x:0,y:0,tilt:0,latch:0};
    const unlock=motion?ease(t,.948,1.074)*(1-ease(t,1.14,1.31)):0;
    const recoil=motion?Math.exp(-Math.pow((t-1.71)/.093,2)):0;
    c.save(); c.translate(x,y); c.scale(scale,scale);
    glow(c,7,112,163+beat.y,32,"rgba(0,5,17,.85)");
    glow(c,4,107,119,18,"rgba(4,4,8,.79)");
    c.translate(beat.x,beat.y+116); c.rotate(beat.tilt-.018*recoil);
    c.scale(1+.042*recoil,1-.057*recoil); c.translate(-128,-500);
    c.drawImage(sheet,0,334,255,178,0,334,255,178);
    const hook=beat.latch+.83*unlock;
    if (angle===0 && !hook) {
      // 完全闭合时使用未经变形的外盖原图，保留金属高光与雕花。
      const h=box.key==="gold"?146:122;
      c.drawImage(sheet,258,226+box.outerY,251,h,4,279,251,h);
    } else {
      if (angle<1.23) {
        c.save(); path(c,face); c.clip();
        const dark=c.createLinearGradient(126,345,121,390);
        dark.addColorStop(0,"rgba(10,1,10,.95)"); dark.addColorStop(1,"rgba(50,12,0,.2)");
        c.globalAlpha*=1-ease(angle,.14,1.23);
        c.fillStyle=dark; c.fillRect(0,332,266,69); c.restore();
      }
      const [ax,ay]=lid(c,sheet,box,angle,hook);
      if (angle<.4 && unlock) shine(c,ax,ay,106,unlock,.38*t);
    }
    if ((beat.latch || unlock) && box.key!=="gold"){
      patch(c,sheet,box.plate,()=>{
        c.translate(74+1.3*beat.latch,378-3*unlock);
        c.rotate(.56*beat.latch-.122*unlock);
        c.translate(-74,-378);
      });
      shine(c,75,388,79,unlock);
    }
    openingLight(c,t,angle,reduced||!!lights);
    lights?.mouths.push({x,y:y-20*scale,s:scale,box,index:boxes.indexOf(box)});
    c.restore();
  }
  function label(c,str,x,y,size,color,width,weight=600,family=font){
    c.save(); c.font=weight+" "+size+"px "+family;
    c.textAlign="center"; c.textBaseline="middle";
    c.lineJoin="round"; c.lineWidth=Math.max(2.5,size*.17);
    c.strokeStyle="rgba(3,17,42,.91)";
    c.shadowColor="#021126"; c.shadowBlur=5;
    c.strokeText(str,x,y,width);
    c.shadowBlur=0;
    const ink=c.createLinearGradient(x-size*.09,y-size*.53,x+size*.09,y+size*.53);
    const metal=boxes.find(box=>box.tint===color);
    if(metal){
      // 金、银、铜分别留出一道暖黄、冰蓝、玫瑰铜的反光切面。
      const silver=metal.key==="silver",bronze=metal.key==="bronze";
      const shade=silver?"#7bb9e5":bronze?"#d97c4c":"#d4932f";
      const edge=silver?"#1a456c":bronze?"#73351c":"#80440e";
      c.lineWidth=Math.max(.85,size*.055);c.strokeStyle=edge;c.strokeText(str,x,y+size*.052,width);
      c.lineWidth=Math.max(.38,size*.022);c.strokeStyle=color;c.strokeText(str,x,y,width);
      ink.addColorStop(0,shade);ink.addColorStop(.15,color);
      ink.addColorStop(.31,"#fffef2");ink.addColorStop(.47,color);
      ink.addColorStop(.5,shade);ink.addColorStop(.57,color);
      ink.addColorStop(.8,"#fffeee");ink.addColorStop(.98,shade);
    }else{
      ink.addColorStop(0,"#ffffff");ink.addColorStop(.41,color);
      ink.addColorStop(.58,weight>=600?"#ffe6b3":"#c4d4eb");
      ink.addColorStop(.8,"#fffdf4");ink.addColorStop(1,color);
    }
    c.fillStyle=ink;c.fillText(str,x,y,width);
    c.restore();
  }
  function legend(c,box,Y){
    // 文字两侧的细金线向外渐隐，背景仍透出主场景。
    for(const sign of [-1,1]){
      c.save(); c.translate(200,Y); c.scale(sign,1);
      const grad=c.createLinearGradient(52,0,151,0);
      grad.addColorStop(0,box.tint); grad.addColorStop(1,"transparent");
      c.fillStyle=grad; c.fillRect(48,-.7,107,1.4);
      path(c,[[43,0],[48,-3],[53,0],[48,3]]);
      c.fill(); c.restore();
    }
    label(c,box.title,200,Y,26,box.tint,85,800,titleFont);
  }
  function sigil(c,x,y,r,time,box,reduced){
    c.save(); c.translate(x,y);
    glow(c,0,0,r*1.42,r*1.42,"rgba(7,33,78,.85)");
    c.rotate(reduced?0:time*.28);
    c.lineWidth=1.35; c.strokeStyle=box.tint;
    for(let j=0;j<4;j++){
      c.beginPath(); c.arc(0,0,r,j*pi/2+.07,(j+1)*pi/2-.07); c.stroke();
      path(c,[[r-3,0],[r,-2],[r+4,0],[r,2]]);
      c.fillStyle=box.tint; c.fill(); c.rotate(pi/2);
    }
    c.globalAlpha*=.55; c.lineWidth=.7;
    c.beginPath(); c.arc(0,0,r+3.5,0,tau); c.stroke();
    c.restore();
  }
  function consumer(row){
    if(!row.servant_name) return "还看不出谁用得最多";
    return row.servant_name+(Number.isSafeInteger(row.servant_count)?" × "+num(row.servant_count):"");
  }
  function drop(c,row,j,total,t,box,reduced,origin,top,space,unit,image,lights){
    const birth=1.56+j*.178;
    if (t<birth) return;
    const p=reduced?1:phase(t,birth,birth+.79), settle=1-(1-p)**3;
    const side=total===2?(j?1:-1):j===0?0:j===1?-1:1;
    const tx=200+side*98;
    const ty=top+space*(total===2 ? .295 : total===1 ? .303 : side ? .43 : .145);
    const size=unit*(side?68:79), lift=Math.sin(pi*p);
    const x=mix(origin[0],tx,settle)+lift*(side?50*side:-29);
    const y=mix(origin[1],ty,settle)-lift*unit*(side?64:19);
    const scale=reduced?1:clamp(p*4)+.22*lift;
    const visible=reduced?1:ease(p,.65,.99);
    const photo=image("item-"+row.id);
    c.save(); c.globalAlpha*=clamp(p*5);
    c.translate(x,y); c.scale(scale,scale);
    if (photo) {
      if (visible) {
        c.save(); c.globalAlpha*=visible;
        sigil(c,0,0,size*.56,t,box,reduced);
        lights?.rings.push({x,y,r:size*.56,box,i:0,j,count:total,photo,size});
        c.restore();
      }
      if(!lights){
        c.save();
        c.rotate((1-p)*(side||1)*.87);
        c.shadowColor="rgba(2,8,18,.84)"; c.shadowBlur=10; c.shadowOffsetY=3;
        c.drawImage(photo,-size/2,-size/2,size,size);
        c.restore();
        if(!reduced)shine(c,size*.36,-size*.34,size*.85,.5+.42*Math.sin(t*4+j),t*.34);
      }
    }
    c.restore();
    if (!visible) return;
    c.save(); c.globalAlpha*=visible;
    const y0=y+size*.56+15*unit+6*(1-visible);
    const max=side?181:309;
    // Captions land on their final baseline while the icon is still settling.
    glow(c,tx,y0+20*unit,max*.72,61*unit,"rgba(2,10,31,.9)");
    label(c,row.name,tx,y0,unit*(side?17:19),"#fffdf9",max,700);
    label(c,"× "+num(row.count),tx,y0+unit*23,unit*(side?22:25),box.tint,max,700,"Georgia,serif");
    label(c,consumer(row),tx,y0+unit*46,unit*14,"#e4f5ff",max,500);
    c.restore();
  }

  function rows(costs,box){
    const items=costs?.[box.key];
    return Array.isArray(items) ? items.filter(it=>it && Number.isSafeInteger(it.id) && it.id>0 &&
      typeof it.name==="string" && it.name && Number.isSafeInteger(it.count) && it.count>0).slice(0,3) : [];
  }
  // 三箱共用同一个开盖时刻，QP 越过前沿后再放出素材。
  const beats=[[.24,"chestLand"],...[.805,1,1.16,1.30,1.38].map(at=>[at,"chestRattle"]),[1.45,"chestOpen"]];
  const lineY=(H,j)=>H*(.292+j*.212);
  function ribbon(c,y,w,tint,progress){
    if(!progress)return;
    c.save();
    c.translate(200,y);c.scale(progress,1);
    const g=c.createLinearGradient(-w,0,w,0);
    g.addColorStop(0,"transparent");g.addColorStop(.46,tint);g.addColorStop(.54,tint);g.addColorStop(1,"transparent");
    c.fillStyle=g;c.fillRect(-w,-.5,w*2,1);
    path(c,[[-7,0],[0,-2.5],[7,0],[0,2.5]]);c.fill();
    c.restore();
  }
  // At .60 s the QP leaves the workshop layer. One continuous arc lands behind
  // the two front edges of the actual gold chest (face, in atlas coordinates).
  function throwQP(c,qp,t,H,{x,y,s}){
    if(t<.6||t>2.39)return;
    const p=phase(t,.6,2.01);
    if(p<1){
      const arc=4*p*(1-p);
      const px=mix(328,x,p),py=mix(H*.54,y+51*s,p)-H*.248*arc;
      const size=mix(72,96*s,p)+arc*11;
      c.save();
      if(p>.7){
        const rim=[face[1],face[2],face[3]].map(([u,v])=>[x+(u-128)*s,y+(v-384)*s]);
        path(c,[[0,0],[400,0],[400,rim[0][1]],...rim,[0,rim[2][1]]]);c.clip();
      }
      glow(c,px,py,size*.9,size*.9,"#66deff96");
      for(let j=1;j<9;j++){
        const u=p-j*.009;
        if(u>0)shine(c,mix(328,x,u)+Math.sin(j*2.4)*11,
          mix(H*.54,y+51*s,u)-H*.992*u*(1-u),29-j*3,.85*arc,p*9+j);
      }
      c.translate(px,py);c.rotate((130+p*396)*pi/180);
      c.drawImage(qp,-size/2,-size/2,size,size);
      c.restore();
    }
    const hit=phase(t,1.93,2.39);
    if(hit>0&&hit<1){
      const power=Math.sin(pi*Math.sqrt(hit));
      glow(c,x,y-24*s,158*s,53*s,"rgba(255,240,173,"+power+")");
      for(let j=0;j<19;j++){
        const a=j*2.4;
        shine(c,x+Math.cos(a)*118*s*hit,y-s*(25+hit*(122+j%6*25)),18+j%4*6,power,a+hit);
      }
    }
  }
  function voyage(c,row,j,length,index,t,H,origin,reduced,image,toss,lights){
    const born=(toss?2.13:1.62)+j*.126+index*.047;
    if(t<=born)return;
    const box=boxes[index],lane=j-(length-1)/2;
    const arrival=(toss?2.9:2.79)+index*.18+j*.075;
    const p=reduced?1:phase(t,born,arrival);
    const a=smooth(p), lift=Math.sin(p*pi);
    const size=Math.min(52,H*.072), ty=lineY(H,index)-size*.42;
    const target=235+lane*102, photo=image("item-"+row.id);
    // 金素材最后一段贴着第一排落位，给题字和用量留出净空。
    const arcH=H*(index===0?.101:.142)+size*.46*(1-Math.abs(lane));
    const side=lane*42+(index===1?16:-8);
    const x=mix(origin.x,target,a)+lift*side;
    const y=Math.max(H*.181+size*.66,mix(origin.y-14,ty,a)-lift*arcH);
    const name=reduced?1:ease(t,arrival-.1,arrival+.2);
    c.save();c.globalAlpha*=clamp(p*5);
    if(lift>0&&!reduced){
      glow(c,x,y,size,size,box.tint+"90");
      for(let j=1;j<=7;j++){
        const q=Math.max(0,p-j*.021), arc=Math.sin(pi*q);
        const px=mix(origin.x,target,smooth(q))+arc*side;
        const py=Math.max(H*.181+size*.66,mix(origin.y-14,ty,smooth(q))-arc*arcH);
        shine(c,px,py,25-j*2,(1-j/8)*lift,p+j);
      }
    }
    if(photo){
      c.save();c.translate(x,y);
      const scale=reduced?1:Math.min(1,p*4)+.13*lift;
      c.scale(scale,scale);
      sigil(c,0,0,size*.556,t,box,reduced);
      lights?.rings.push({x,y,r:size*.556,box,i:index,j,count:length,photo,size});
      if(!lights){
        c.rotate(lift*(lane*.37-.12));
        c.drawImage(photo,-size/2,-size/2,size,size);
      }
      if(!reduced)shine(c,size*.34,-size*.35,42,Math.max(0,1-Math.abs(t-arrival)*4),.7+t);
      c.restore();
    }else if(!name){
      shine(c,x,y,size,lift);
    }
    if(name){
      const base=ty+size*.86+6*(1-name);
      c.globalAlpha*=name;
      label(c,row.name,target,base,15,"#fffbf0",96,600);
      label(c,"× "+num(row.count),target,base+23,21,box.tint,94,700,"Georgia,serif");
    }
    c.restore();
  }

  // 读数期文字和箱子保留在底稿里。单独绘制素材原图，随高光依次浮起，缺图不画空环。
  function glimmer(c,{mouths,rings},time,all,low){
    const beat=all?1.72:.93;
    const rowTime=time/beat;
    const focus=Math.floor(rowTime)%3;
    const phaseInRow=rowTime%1;
    for(const {x,y,s,box,index} of mouths){
      const lit=all&&focus===index?1-ease(phaseInRow,0,.49):0;
      const strength=.54+.16*Math.sin(time*3.1+index*2)+lit*.28;
      c.save();
      c.globalAlpha*=strength;
      c.globalCompositeOperation="lighter";
      glow(c,x,y-33*s,148*s,80*s,box.tint+"a1");
      c.restore();
      for(let k=0;k<(low?6:14);k++){
        const age=(time*(.54+k%3*.09)+k*.618+index*.23)%1;
        const drift=Math.sin(5*k+time*2.4+index)*age*34+47*Math.sin(k*4);
        const size=(21+k%4*13)*Math.max(.28,s);
        shine(c,x+s*drift,y-(56+134*(k%5)/4)*s*age,
          size,(.6+lit*.23)*Math.sin(pi*age),time*.8+k);
      }
    }
    for(const {x,y,r,box,i,j,count,photo,size} of rings){
      // 金、银、铜依次掠过本排。单看一箱时按落位顺序逐件亮起。
      const p=all?(focus===i?phase(phaseInRow,.07+j*.57/count,.43+j*.57/count):0)
        :(Math.floor(rowTime)%count===j?phaseInRow:0);
      const power=Math.sin(pi*p);
      const a=time*1.53+i*2.1+j*.63;
      const float=(1+Math.sin(a*1.57))*.5*ease(time,0,.46);
      const lift=size*(.035*float+.073*power*power);
      const width=size*(1+.066*power*power);
      c.save();
      c.translate(x,y);
      c.drawImage(photo,-width/2,-width/2-lift,width,width);
      c.globalCompositeOperation="lighter";
      c.strokeStyle=box.tint;
      for(let k=0;k<2;k++){
        const start=a+k*pi;
        c.lineWidth=1.5;
        c.globalAlpha=.39+.17*Math.sin(a+k);
        c.beginPath();c.arc(0,0,r+2,start,start+.81);c.stroke();
        shine(c,Math.cos(start+.81)*(r+2),Math.sin(start+.81)*(r+2),r*.73,.95,a);
      }
      if(power>.001){
        const end=pi*(1+p);
        const xh=(r+1)*Math.cos(end),yh=(r+1)*Math.sin(end);
        c.globalAlpha=power;
        c.lineWidth=2;
        c.beginPath();c.arc(0,0,r+1,end-.83,end);c.stroke();
        glow(c,xh,yh,r*.91,r*.53,box.tint+"73");
        shine(c,xh,yh,r*1.98,.95,end+.5);
      }
      c.restore();
    }
  }

  function mount(host,{costs,qp=null,image=()=>null,cue=()=>{},replay=false,reduced=false,waiting=false,low=false,selected:onSelect=()=>{}}={}){
    prepare();
    const canvas=document.createElement("canvas"), c=canvas.getContext("2d");
    const lists=boxes.map(box=>rows(costs,box));
    canvas.style.cssText="position:absolute;inset:0;display:block;width:100%;height:100%;pointer-events:none";
    canvas.setAttribute("role","img");
    host.append(canvas);
    const buttons=[], disposers=[];
    const mast=host.querySelector?.(".vault-heading");
    let tossing=false;
    let backdrop=null,lights=null;
    const readAt=()=>selected===3?3.82:3;
    function releaseBackdrop(){
      if(backdrop)backdrop.width=backdrop.height=0;
      backdrop=lights=null;
    }
    function paintLight(){
      // 用同一张离屏底稿恢复透明背景，不反复投影箱盖、排印描边文字或写入按钮布局。
      if(backdrop){
        c.save();c.setTransform(1,0,0,1,0,0);
        c.globalCompositeOperation="copy";
        c.drawImage(backdrop,0,0);c.restore();
      }
      glimmer(c,lights,seconds-readAt(),selected===3,low);
    }
    let alive=true, paused=false, selected=replay?-1:0, seconds=0, previous=-1, raf=0, last=0;
    function dimensions(){
      const w=host.clientWidth,h=host.clientHeight;
      if(!w || !h || !c) return 0;
      // 小屏的铜字和银字需要保留细亮边。低带宽模式维持设备分辨率。
      const pixel=Math.min(2.5,Math.max(low?1:1.7,window.devicePixelRatio||1),1700/Math.max(w,h));
      const width=Math.round(w*pixel),height=Math.round(h*pixel);
      if(canvas.width!==width || canvas.height!==height) {
        canvas.width=width; canvas.height=height;
      }
      c.setTransform(1,0,0,1,0,0);
      c.clearRect(0,0,width,height);
      c.setTransform(width/400,0,0,width/400,0,0);
      c.imageSmoothingEnabled=true;
      c.imageSmoothingQuality="high";
      return 400*height/width;
    }
    const most=lists.flat().reduce((best,row)=>!best||row.count>best.count?row:best,null);
    const answer=most?"光是"+most.name+"，就用了约 "+num(most.count)+" 个":"这次还没查到素材用量";
    function trio(H,t,preview=false){
      const finish=readAt();
      const still=preview||reduced, settled=reduced?Number(t>=1.45):ease(t,2.48,3.48);
      const intro=still||waiting?1:ease(t,0,.58);
      const step=waiting||reduced?1:ease(t,.96,1.5);
      const centres=[{x:178+22*step,y:H*(.5+.071*step),s:.625},
        {x:66,y:H*.485,s:.415},{x:305,y:H*.489,s:.412}];
      const charge=reduced||preview?0:ease(t,.24,1.39)*(1-ease(t,1.39,1.75));
      const seal=(1-ease(t,2.15,2.87)*(most?1:.22))*intro;
      if(host.style?.setProperty){
        host.style.setProperty("--seal",String(seal*(.7+.3*charge)));
        host.style.setProperty("--seal-y",100*(centres[0].y+64)/H+"%");
        host.style.setProperty("--seal-angle",(still?0:t*.39+charge*.37)+"rad");
      }
      if(seal){
        c.save();c.globalAlpha*=seal;
        const base=centres[0].y+64;
        glow(c,200,base,213,56,"#ffa22257");
        for(let i=0;i<34;i++){
          const u=(.618*i+(still?0:t*.56))%1,angle=i*2.4+t*.42;
          const x=200+(177-29*u)*Math.cos(angle),y=base+51*Math.sin(angle)-u*(90+i%5*20);
          shine(c,x,y,9+i%6*3,Math.sin(pi*u)*.74,angle);
        }
        c.restore();
      }
      if(settled&&most){
        c.save();c.globalAlpha*=settled;
        glow(c,200,H*.51,410,H*.51,"#01091de0");c.restore();
      }
      c.save();c.globalAlpha*=intro;
      glow(c,200,H*.157,231,83,"rgba(2,9,30,.91)");

      const heading=preview?1:reduced?Number(t<1.45):1-ease(t,1.3,1.68);
      if(heading){
        c.globalAlpha*=heading;
        label(c,most?"你用得最多的素材是哪样？":"金、银、铜，一起开箱",200,H*.127+45,15,"#ffeed7",350,500);
      }else if(settled){
        c.globalAlpha*=settled;
        label(c,answer,200,H*.127+43,16,"#fff2cb",365,600);
      }
      c.restore();
      // 收起宝箱时，带颜色的光从开口延伸到对应一排的最后一件素材。
      if(settled&&most){
        c.save();c.globalAlpha*=settled;
        for(const [i,box] of boxes.entries()){
          const y=lineY(H,i);
          glow(c,200,y,304,H*.151,"#030e24da");
          glow(c,67,y-8,127,H*.114,box.tint+"32");
          if(i)ribbon(c,y-H*.101,191,box.tint+"bb",settled);
          const titleAt=3+i*.17;
          c.save();c.globalAlpha*=reduced?1:ease(t,titleAt,titleAt+.22);
          label(c,box.title,45,y+30,18,box.tint,65,800,titleFont);
          if(!lists[i].length)label(c,emptyMessage,235,y,15,"#e1e8f2",279,500);
          c.restore();
        }
        c.globalAlpha*=reduced?1:ease(t,finish-.42,finish-.02);
        label(c,"点一排，看看谁用得最多",200,H*.854,15,"#fff2d5",330,500);
        if(costs?.partial)label(c,"只算了有记录的部分",200,H*.854+22,13,"#c3d3e7",315,500);
        c.restore();
      }
      for(const [i,button] of buttons.entries()){
        const active=!preview&&t>=finish-.27&&lists[i].length>0;
        button.disabled=!active;
        button.style.pointerEvents=active?"auto":"none";
        button.style.left="2%";button.style.top=(lineY(H,i)/H-.1)*100+"%";
        button.style.width="96%";button.style.height="20%";
        button.setAttribute("aria-pressed","false");
        button.setAttribute("aria-label","查看"+boxes[i].title+"用量");
      }
      for(const i of [1,2,0]){
        const box=boxes[i],{x,y,s}=centres[i],rowY=lineY(H,i);
        const settle=!most?0:reduced?settled:ease(t,2.42+i*.17,3.19+i*.17);
        const land=preview||reduced?1:phase(t,.037*i,.24+.037*i);
        const bounce=still?0:Math.sin(pi*phase(t,.24+i*.037,.49+i*.037));
        const lift=waiting?22*Math.sin(pi*land):60*(1-land*land);
        const cx=mix(x,39,settle),cy=mix(y-lift-bounce*8,rowY-8,settle);
        const scale=mix(s,.213,settle);
        if(i===0)host.takeoff=[cx/400,(cy-20*scale)/H];
        c.save();c.globalAlpha*=still||waiting?1:clamp(.3+2*land);
        if(seal){
          glow(c,cx,cy+100*s,s*217,28,box.tint+"77");
          c.save();c.globalAlpha*=seal*(.63+charge*.34);
          c.translate(cx,cy+101*s);c.scale(1,.25);
          c.rotate((i===1?1:-1)*t*.66);c.strokeStyle=box.tint;c.lineWidth=1.4;
          for(let j=0;j<4;j++){
            const a=j*pi/2;
            c.beginPath();c.arc(0,0,s*151,a+.09,a+pi/2-.09);c.stroke();
            shine(c,151*s*Math.cos(a),151*s*Math.sin(a),48,.95);
          }
          c.restore();
        }
        if(!still&&t>.24&&t<1.55){
          const pulse=ease(t,.24,.57);
          glow(c,cx,cy+90*s,s*254,54,box.tint+"80");
          c.save();c.globalAlpha*=1-pulse;c.strokeStyle=box.tint;c.lineWidth=3;
          c.translate(cx,cy+102*s);c.scale(1,.24);c.beginPath();c.arc(0,0,147*s*pulse,0,tau);c.stroke();c.restore();
          for(let k=0;k<14;k++){
            const a=k*2.4+charge*1.2, radius=(175-140*charge)*s;
            shine(c,cx+radius*Math.cos(a),cy+radius*Math.sin(a),11+k%5*3,charge,a);
          }
        }
        chest(c,box,cx,cy,scale,reduced?(t>=1.45?3:0):Math.max(0,t-.33),reduced,0,lights);
        c.restore();
      }
      if(tossing)throwQP(c,qp,t,H,centres[0]);
      for(const [i,list] of lists.entries()){
        for(const [j,row] of list.entries())voyage(c,row,j,list.length,i,t,H,centres[i],reduced,image,tossing,lights);
      }
    }
    function picker(H){
      const ready=selected<0, y=H*(ready ? .5 : .85);
      const s=Math.min(ready ? .435 : .275,H*(ready ? .001 : .00052));
      for(const [j,button] of buttons.entries()){
        const x=200+(j-1)*(ready?128:104);
        const w=ready?124:97;
        button.disabled=false;button.style.pointerEvents="auto";
        button.setAttribute("aria-label","打开"+boxes[j].title+"宝箱");
        button.style.left=(x-w/2)/4+"%";
        button.style.top=(y-114*s)/H*100+"%";
        button.style.width=w/4+"%";
        button.style.height=228*s/H*100+"%";
        button.setAttribute("aria-pressed",String(j===selected));
        if(selected===j) glow(c,x,y+14,57,36,"rgba(255,206,101,.82)");
        // The manual picker catches the coin, then closes without selecting a row.
        if(j===0&&tossing){
          chest(c,boxes[j],x,y,s,Math.max(0,seconds-.33),false,ease(seconds,2.35,3.08));
        }else chest(c,boxes[j],x,y,s,0,true);
      }
      if(ready)host.takeoff=[72/400,(y-20*s)/H];
      if(tossing)throwQP(c,qp,seconds,H,{x:72,y,s});
    }
    const summaries=lists.map((list,i)=>boxes[i].title+"。"+(list.length?list.map(r=>
      r.name+" × "+num(r.count)+"，"+(r.servant_name?"用得最多的是":"")+consumer(r)).join("。"):emptyMessage));
    function describe(){
      const text=selected<0?(waiting?"仓库里的常客":"选一个宝箱"):
        selected===3?(seconds<1.5?"金银铜宝箱":most?summaries.join("。"):answer):
        seconds<1.5?boxes[selected].title+"宝箱":summaries[selected];
      if(canvas.getAttribute("aria-label")!==text) canvas.setAttribute("aria-label",text);
    }
    function draw(){
      if(!alive) return;
      // 穿过工房表盘时宝箱尚未出现，无需反复清空大画布。
      if(seconds<0&&selected>=0)return;
      const H=dimensions();
      if (!H) return;
      const reading=replay&&!reduced&&selected>=0&&seconds>=readAt();
      lights=reading?{mouths:[],rings:[]}:null;
      drawContents(H);
      if(!reading)return;
      backdrop??=document.createElement("canvas");
      backdrop.width=canvas.width;backdrop.height=canvas.height;
      const layer=backdrop.getContext("2d");
      if(layer)layer.drawImage(canvas,0,0);
      else {releaseBackdrop();dimensions();drawContents(H);return;}
      if(lights)glimmer(c,lights,seconds-readAt(),selected===3,low);
    }
    function drawContents(H){
      describe();
      if(mast)mast.hidden=selected>=0&&selected!==3;

      if(selected===3||waiting&&selected<0){trio(H,seconds,selected<0);return;}
      if(host.style?.setProperty)host.style.setProperty("--seal","0");
      if (replay) picker(H);
      if (selected<0) return;
      const box=boxes[selected], list=lists[selected], t=seconds;
      const top=H*.1, space=H*(replay ? .67 : .79), unit=Math.min(1,space/540);
      const reveal=reduced?Number(t>=1.46):ease(t,1.46,2.4);
      const shift=reduced?reveal:ease(t,1.48,2.58);
      let scale=mix(Math.min(1.035,H/517),unit*(list.length ? .608 : .91),shift);
      // 打开时右端板越过后沿，取景略向左移，为最大回弹留出边距。
      const pan=reduced?shift:ease(t,1.12,1.68);
      let x=200-28*pan+10*shift;
      let y=mix(H*.5,top+space*(list.length ? .809 : .595),shift);
      c.save();
      if(!replay && !reduced && selected!==boxes.length-1) c.globalAlpha*=1-ease(t,5.7,6);
      if(reveal){
        c.save(); c.globalAlpha*=reveal;
        legend(c,box,top+13*unit);
        if (!list.length){
          label(c,emptyMessage,200,top+space*.225,18*unit,"#fff7dc",365);
        }else{
          const method=costs?.partial?"这些是目前能算出来的用量。":"按现在的练度，估计用了这么多。";
          label(c,method,200,top+space-6*unit,13*unit,"#eaf6ff",370,500);
        }
        c.restore();
      }
      host.takeoff=[x/400,(y-20*scale)/H];
      chest(c,box,x,y,scale,replay&&!reduced?Math.max(0,t-.33):t,reduced,0,lights);
      for(let i=0;i<list.length;i++){
        drop(c,list[i],i,list.length,t,box,reduced,[x,y-23*scale],top,space,unit,image,lights);
      }
      c.restore();
    }
    function show(index,t){
      if(!alive)return;
      const was=selected===index?previous:-1;
      selected=index; seconds=t;
      // 一次开盖只触发一份原声。后台或掉帧时跳过错过的摇晃，不在同一帧叠放。
      if(was>=0 && t>was && t-was<.45){
        for(let i=beats.length-1;i>=0;i--){
          const [at,kind]=beats[i];
          if(was<at && t>=at){
            if(kind!=="chestRattle")cue(kind);
            else if(!reduced)cue(kind,{intensity:(at-.55)/.9});
            break;
          }
        }
      }
      previous=t; draw();
    }
    const endTime=()=>selected<0?3.08:!reduced?Infinity:selected===3?3.82:5.55;
    const interval=()=>lights?(low?82:40):32;
    function frame(now){
      if(!alive || paused || document.hidden) return;
      const dt=Math.max(0,(now-last)/1000);
      // 到发声点立即画一次，在高刷手机上其余帧约 30 帧/秒。
      if(dt*1000<interval()&&!beats.some(([at])=>seconds<at&&seconds+dt>=at)){
        raf=requestAnimationFrame(frame);return;
      }
      last=now;
      const end=endTime();
      if(lights){seconds+=dt;paintLight();}
      else show(selected,Math.min(end,seconds+dt));
      raf=seconds<end?requestAnimationFrame(frame):0;
    }
    function play(index,lead=0){
      if (!alive || paused) return;
      cancelAnimationFrame(raf);
      releaseBackdrop();previous=-1;remainder=0;last=performance.now();
      tossing=!!qp&&lead>0&&!reduced&&(index===3||index<0);
      if(lead>0&&index>=0){
        if(c){c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,canvas.width,canvas.height);}
        for(const button of buttons){button.disabled=true;button.style.pointerEvents="none";}
        canvas.setAttribute("aria-label","工房的金环打开了宝库");
      }
      show(index,-lead); raf=requestAnimationFrame(frame);
    }
    let remainder=0;
    function visibility(){
      if (paused || document.hidden){
        // 限帧间隔中的时间也已计入整幕播放，恢复时不能丢掉它。两次隐藏只记一次。
        if(raf)remainder=Math.min(interval(),Math.max(0,performance.now()-last));
        cancelAnimationFrame(raf);raf=0;
      }
      else if (alive && (selected>=0||tossing) && seconds<endTime()){
        cancelAnimationFrame(raf); last=performance.now()-remainder;remainder=0;
        raf=requestAnimationFrame(frame);
      }
    }
    if(replay){
      boxes.forEach((box,index)=>{
        const button=document.createElement("button");
        button.type="button"; button.dataset.box=box.key;
        button.setAttribute("aria-label","打开"+box.title+"宝箱");
        button.style.cssText="position:absolute;display:block;padding:0;border:0;background:none;cursor:pointer;touch-action:pan-y";
        const click=()=>{
          if(!alive||paused||document.hidden)return;
          play(index);onSelect(index);
        };
        button.addEventListener("click",click);
        disposers.push(()=>button.removeEventListener("click",click));
        buttons.push(button); host.append(button);
      });
      document.addEventListener("visibilitychange",visibility);
      disposers.push(()=>document.removeEventListener("visibilitychange",visibility));
    }
    const observer=typeof ResizeObserver==="function"?new ResizeObserver(draw):null;
    observer?.observe(host);
    mounted.add(draw); draw();
    return {
      play,
      refresh(){if(!raf||paused||lights)draw();},
      pause(stop){
        if(!replay||paused===stop)return;
        paused=stop;visibility();
      },
      seek(value){
        if(!alive || replay || !Number.isFinite(value)) return;
        const absolute=Math.min(18,Math.max(0,value));
        const index=Math.min(2,Math.floor(absolute/6));
        show(index,absolute-6*index);
      },
      destroy(keepLastFrame=false){
        alive=false; cancelAnimationFrame(raf); observer?.disconnect();releaseBackdrop();
        mounted.delete(draw);
        for (const dispose of disposers) dispose();
        for (const button of buttons) button.remove();
        if(!keepLastFrame)canvas.remove();
      }
    };
  }
  function drawOpenChest(ctx,kind,cx,baseY,scale=0.62){
    const box=boxes.find(b=>b.key===kind);
    if(!box||!atlas.get(box.key)||!ctx?.save)return false;
    chest(ctx,box,cx,baseY-118*scale,scale,4.0,true);
    return true;
  }
  return {prepare,mount,emission,drawOpenChest};
})();
