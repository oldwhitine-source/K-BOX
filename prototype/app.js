'use strict';
let cards=[],labels={},accents={};
let selected='all',current=null,seen=new Set(),busy=false,draws=0,revealed=false;
const $=id=>document.getElementById(id); let buttons=[];
function render(card){$('category').textContent=labels[card.cat];for(const k of ['title','concept','body','insight'])$(k).textContent=card[k];$('sourceText').textContent=(card.verification==='verified'?'已人工核验':'尚未核验事实')+' · '+(card.sources?.map(s=>s.title+(s.url?' '+s.url:'')).join('；')||card.source||'暂无来源');$('source').open=false;$('card').style.setProperty('--accent',accents[card.cat]);}
function choose(){const pool=cards.filter(c=>selected==='all'||c.cat===selected);let available=pool.filter(c=>!seen.has(c.id));let reset=false;if(!available.length){pool.forEach(c=>seen.delete(c.id));available=pool.filter(c=>c.id!==current?.id);if(!available.length)available=pool;reset=true;}return{next:available[Math.floor(Math.random()*available.length)],reset};}
const pause=ms=>new Promise(r=>setTimeout(r,matchMedia('(prefers-reduced-motion: reduce)').matches?0:ms));
function lock(value){busy=value;buttons.forEach(b=>b.disabled=value||(b.dataset.category!=='all'&&!cards.some(c=>c.cat===b.dataset.category)));$('draw').disabled=value;$('reveal').disabled=value;$('card').setAttribute('aria-busy',String(value));}
function showContent(){render(current);$('reveal').hidden=true;$('front').hidden=false;revealed=true;seen.add(current.id);draws++;$('draw').firstChild.textContent='再抽一张';$('status').textContent=`本次已揭晓 ${draws} 张 · 优先抽取未读卡片`;}
function prepare(){const{next,reset}=choose();if(!next){$('status').textContent='这个领域暂时没有可展示卡片';return;}current=next;if(draws>0){showContent();if(reset)$('status').textContent='新的一轮，或许会有不同的发现';return;}revealed=false;$('front').hidden=true;$('reveal').hidden=false;$('source').open=false;$('draw').firstChild.textContent='揭晓这张';$('status').textContent='已为你抽好一张 · 点击卡片揭晓';}
async function draw(){if(busy)return;lock(true);$('card').className='glass card leaving';await pause(170);prepare();$('card').className='glass card entering';await pause(280);lock(false);}
async function reveal(event){if(busy||revealed)return;const fromBack=document.activeElement===$('reveal');lock(true);await physicalTilt(event);$('card').className='glass card flip-out';await pause(180);showContent();$('card').className='glass card flip-in';await pause(240);lock(false);if(fromBack)$('draw').focus({preventScroll:true});}
let tiltAnimation;
async function physicalTilt(event){if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;const el=$('card'),rect=el.getBoundingClientRect();const pointer=event?.detail>0&&event.target&&el.contains(event.target);const x=pointer?Math.max(-1,Math.min(1,(event.clientX-rect.left)/rect.width*2-1)):0;const y=pointer?Math.max(-1,Math.min(1,(event.clientY-rect.top)/rect.height*2-1)):0;tiltAnimation?.cancel();el.classList.remove('entering','flip-in');tiltAnimation=el.animate([{transform:'rotateX(0) rotateY(0) scale(1)'},{transform:`rotateX(${-y*4}deg) rotateY(${x*5}deg) scale(.994)`,offset:.3},{transform:`rotateX(${y*.7}deg) rotateY(${-x*.9}deg) scale(1)`,offset:.72},{transform:'rotateX(0) rotateY(0) scale(1)'}],{duration:360,easing:'cubic-bezier(.2,.7,.25,1)'});await tiltAnimation.finished.catch(()=>{});}
$('card').addEventListener('click',event=>{if(!busy&&revealed&&!event.target.closest('button,a,summary,details')&&!window.getSelection().toString())physicalTilt(event);});

async function initialize(){
 lock(true);$('status').textContent='正在读取知识库…';
 try{const responses=await Promise.all([fetch('/api/cards'),fetch('/api/categories')]);if(responses.some(r=>!r.ok))throw Error('load');const[data,categories]=await Promise.all(responses.map(r=>r.json()));cards=data;
 const nav=document.querySelector('.filters');nav.replaceChildren();for(const cat of [{id:'all',name:'随便看看'},...categories]){labels[cat.id]=cat.name;accents[cat.id]=cat.accent;const b=document.createElement('button');b.className='glass'+(cat.id==='all'?' selected':'');b.dataset.category=cat.id;b.setAttribute('aria-pressed',String(cat.id==='all'));if(cat.accent){const dot=document.createElement('i');dot.className='dot';dot.style.background=`rgb(${cat.accent})`;b.append(dot);}b.append(document.createTextNode(cat.name));nav.append(b);}buttons=[...nav.querySelectorAll('button')];
 buttons.forEach(b=>b.addEventListener('click',()=>{if(busy||selected===b.dataset.category)return;selected=b.dataset.category;buttons.forEach(x=>{x.classList.toggle('selected',x===b);x.setAttribute('aria-pressed',String(x===b));});draw();}));
 document.querySelector('footer span').textContent=`${cards.length} 张卡片 · ${cards.filter(c=>c.status==='demo').length} 张演示内容`;
 if(!cards.length){$('front').hidden=true;$('reveal').hidden=true;$('status').textContent='知识库暂时没有已发布卡片';return;}
 prepare();lock(false);buttons.filter(b=>b.dataset.category!=='all'&&!cards.some(c=>c.cat===b.dataset.category)).forEach(b=>b.disabled=true);
 }catch{$('reveal').hidden=true;$('status').textContent='知识库读取失败，请刷新重试';}
}
$('draw').addEventListener('click',()=>revealed?draw():reveal());$('reveal').addEventListener('click',reveal);initialize();


