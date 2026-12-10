import { Shape, Path, ExtrudeGeometry, Mesh } from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import C from 'clipper-lib';
import { svgScale } from './svg-size.js';

const byId = id => document.getElementById(id);
const canvas = byId('canvas'), ctx = canvas.getContext('2d');
const example = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 116"><path fill-rule="evenodd" d="M22 8H178Q192 8 192 22V94Q192 108 178 108H22Q8 108 8 94V22Q8 8 22 8Z M28 58a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z M152 58a10 10 0 1 0 20 0a10 10 0 1 0 -20 0Z M100 28 109 47 130 50 115 65 119 86 100 76 81 86 85 65 70 50 91 47Z"/></svg>';
let outline, model, name, size, warning, loadId = 0;
let sizingAxis = null;
let yaw = -.24, pitch = .68, zoom = 1;

function union(paths, fill, tree = false) {
  const output = tree ? new C.PolyTree() : new C.Paths();
  const clip = new C.Clipper(C.Clipper.ioStrictlySimple);
  if (clip.AddPaths(paths, C.PolyType.ptSubject, true)) {
    if (!clip.Execute(C.ClipType.ctUnion, output, fill, fill)) throw Error('Не удалось объединить контуры.');
  }
  return output;
}
const nonzero = C.PolyFillType.pftNonZero;

export function parseOutline(svg) {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg') throw Error('Файл не является корректным SVG.');
  const unsupported = new Set();
  for (const [selector, label] of [['text','текст'], ['image','растровые изображения'], ['[clip-path],clipPath,[mask],mask','маски и обрезка'], ['[stroke-dasharray]','пунктир']]) {
    if (doc.querySelector(selector)) unsupported.add(label);
  }

  const elements = new SVGLoader().parse(svg).paths;
  const groups = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, points = 0;
  function collect(polygons, fill) {
    for (const polygon of polygons) for (const p of polygon) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw Error('В SVG есть некорректные координаты.');
      minX = Math.min(minX,p.x); minY = Math.min(minY,p.y);
      maxX = Math.max(maxX,p.x); maxY = Math.max(maxY,p.y);
      if (++points > 350000) throw Error('Слишком много точек. Упростите контуры в SVG.');
    }
    groups.push({polygons, fill});
  }

  for (const element of elements) {
    const {style, node} = element.userData;
    if (style.visibility === 'hidden' || node.closest('defs,symbol,clipPath,mask,pattern') || node.closest('[display="none"],[opacity="0"]')) continue;
    const paths = element.subPaths.map(path => path.getPoints(32));
    if (style.fill !== 'none' && style.fillOpacity !== 0 && style.opacity !== 0) {
      collect(paths.filter(path => path.length >= 3), style.fillRule === 'evenodd' ? C.PolyFillType.pftEvenOdd : nonzero);
    }
    if (style.stroke && style.stroke !== 'none' && style.strokeWidth > 0 && style.strokeOpacity !== 0 && style.opacity !== 0) {
      // Build strokes in SVG local coordinates, then transform the expanded outlines.
      const transform = element.userData.transform;
      const inverse = transform.clone().invert();
      const localStyle = {...style, strokeWidth:style.strokeWidth/Math.sqrt(Math.abs(transform.determinant()))};
      const triangles = [];
      for (const path of paths) {
        const unique = path.filter((p,i) => !i || !p.equals(path[i-1]));
        if (unique.length < 2) continue;
        const geometry = SVGLoader.pointsToStroke(unique.map(p => p.clone().applyMatrix3(inverse)), localStyle, 16, 0);
        if (!geometry) continue;
        const position = geometry.getAttribute('position');
        for (let i=0;i<position.count;i+=3) {
          const triangle = [0,1,2].map(j => unique[0].clone().set(position.getX(i+j),position.getY(i+j)).applyMatrix3(transform));
          const [a,b,c] = triangle;
          if ((b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x) < 0) triangle.reverse();
          triangles.push(triangle);
        }
        geometry.dispose();
      }
      collect(triangles, nonzero);
    }
  }

  const span = Math.max(maxX-minX,maxY-minY);
  if (!(span > 0 && Number.isFinite(span))) throw Error('В SVG нет векторных контуров. Преобразуйте текст в кривые.');
  const quantize = 1e7/span;
  const merged = [];
  for (const {polygons,fill} of groups) {
    const integer = polygons.map(path => path.map(p => ({X:Math.round((p.x-minX)*quantize),Y:Math.round((p.y-minY)*quantize)})));
    for (const path of union(integer, fill)) merged.push(path);
  }
  const tree = union(merged, nonzero, true);
  const parts = [];
  function visit(node) {
    if (!node.IsHole() && node.Contour().length) {
      parts.push({border:node.Contour(), holes:node.Childs().map(child => child.Contour())});
    }
    node.Childs().forEach(visit);
  }
  visit(tree);
  if (!parts.length) throw Error('Контуры не образуют площадь. Замкните линии или задайте им обводку.');
  let x0=Infinity, x1=-Infinity, y0=Infinity, y1=-Infinity;
  for (const {border} of parts) for (const p of border) {
    x0=Math.min(x0,p.X); x1=Math.max(x1,p.X); y0=Math.min(y0,p.Y); y1=Math.max(y1,p.Y);
  }
  const [scaleX,scaleY] = svgScale(doc.documentElement);
  const originalWidth = (x1-x0)/quantize*scaleX;
  const originalHeight = (y1-y0)/quantize*scaleY;
  return {parts,x0,y0,x1,y1,originalWidth,originalHeight,unsupported:[...unsupported]};
}

export function makeModel(outline, width, depth, height = width*outline.originalHeight/outline.originalWidth) {
  const {parts,x0,y0,x1,y1} = outline;
  const scaleX = width/(x1-x0);
  const scaleY = height/(y1-y0);
  function trace(path, points) {
    points.forEach((p,i) => path[i?'lineTo':'moveTo']((p.X-x0)*scaleX,(y1-p.Y)*scaleY));
    path.closePath();
    return path;
  }
  const shapes = parts.map(({border,holes}) => {
    const shape = trace(new Shape(),border);
    shape.holes = holes.map(hole => trace(new Path(),hole));
    return shape;
  });
  return new ExtrudeGeometry(shapes,{depth,bevelEnabled:false,steps:1});
}

function draw() {
  const ratio = Math.min(devicePixelRatio,2);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = Math.round(w*ratio); canvas.height = Math.round(h*ratio);
  ctx.scale(ratio,ratio);
  ctx.strokeStyle='#20343e';
  ctx.beginPath();
  for(let x=w/2%24;x<w;x+=24){ctx.moveTo(x,0);ctx.lineTo(x,h);}
  for(let y=h/2%24;y<h;y+=24){ctx.moveTo(0,y);ctx.lineTo(w,y);}
  ctx.stroke();
  if (!model) return;
  const s = .82*Math.min(w,h)*zoom/Math.hypot(...size);
  const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const positions=model.getAttribute('position'), normals=model.getAttribute('normal');
  function project(i) {
    const x=positions.getX(i)-size[0]/2,y=positions.getY(i)-size[1]/2,z=positions.getZ(i)-size[2]/2;
    const v=sy*x+cy*y;
    return [w/2+s*(cy*x-sy*y),h/2-s*(cp*v+sp*z),cp*z-sp*v];
  }
  const faces=[];
  for(let i=0;i<positions.count;i+=3){
    const a=project(i),b=project(i+1),c=project(i+2);
    if((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])>=0)continue;
    const light=Math.max(0,.35*normals.getX(i)-.42*normals.getY(i)+.82*normals.getZ(i));
    faces.push({a,b,c,z:a[2]+b[2]+c[2],color:'rgb('+Math.round(40+85*light)+','+Math.round(117+135*light)+','+Math.round(105+100*light)+')'});
  }
  faces.sort((a,b)=>a.z-b.z);
  for(const {a,b,c,color} of faces){
    ctx.beginPath();ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);ctx.lineTo(c[0],c[1]);ctx.closePath();
    ctx.fillStyle=ctx.strokeStyle=color;ctx.lineWidth=.65;ctx.fill();ctx.stroke();
  }
}

function update() {
  model?.dispose(); model=null;
  byId('export').disabled=true; byId('size').textContent='';
  byId('reset-size').disabled = !outline;
  if (!outline) {
    byId('width').value = byId('height').value = '';
    draw();return;
  }
  const depth = byId('depth').valueAsNumber;
  const {originalWidth,originalHeight} = outline;
  const aspect = originalWidth/originalHeight;
  const width = sizingAxis === 'width' ? byId('width').valueAsNumber :
    sizingAxis === 'height' ? byId('height').valueAsNumber*aspect : originalWidth;
  const height = sizingAxis === 'height' ? byId('height').valueAsNumber :
    sizingAxis === 'width' ? byId('width').valueAsNumber/aspect : originalHeight;
  const fieldValue = n => Number.isFinite(n) && n > 0 ? String(Number(n.toPrecision(12))) : '';
  if (sizingAxis !== 'width') byId('width').value = fieldValue(width);
  if (sizingAxis !== 'height') byId('height').value = fieldValue(height);
  if (![width,height].every(n=>Number.isFinite(n)&&n>0) || !(depth >= .01 && depth <= 100000)) {
    byId('status').textContent='Введите положительные ширину и высоту и толщину от 0,01 до 100 000 мм.';draw();return;
  }
  try{
    model=makeModel(outline,width,depth,height);
    size=[width,height,depth];
    const format = value => value.toLocaleString('ru',{maximumSignificantDigits:8});
    byId('size').textContent='Ширина '+format(width)+' мм · Высота '+format(height)+' мм · Толщина '+format(depth)+' мм';
    byId('status').textContent=warning || 'Отдельных контуров: '+outline.parts.length;
    byId('export').disabled=false;
  }catch(error){byId('status').textContent=error.message;}
  draw();
}

function load(svg, filename) {
  outline=null;name=filename;warning='';sizingAxis=null;
  byId('filename').textContent=filename;
  try {
    outline=parseOutline(svg);
    if(outline.unsupported.length) warning='Особенности SVG: '+outline.unsupported.join(', ')+'. Преобразуйте их в обычные контуры для точного результата.';
    zoom=1;
  }catch(error){byId('status').textContent=error.message;}
  update();
}
async function loadFile(file){
  if(!file)return;
  const id=++loadId;
  try{
    if(file.size>8*1024*1024)throw Error('Размер SVG превышает 8 МБ.');
    const svg=await file.text();
    if(id===loadId)load(svg,file.name);
  }catch(error){if(id===loadId){outline=null;byId('filename').textContent=file.name;byId('status').textContent=error.message;update();}}
}

byId('file').onchange=e=>{loadFile(e.target.files[0]);e.target.value='';};
const drop=byId('drop');
drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
drop.ondragleave=()=>drop.classList.remove('over');
drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');loadFile(e.dataTransfer.files[0]);};
byId('sample').onclick=()=>{++loadId;load(example,'primer.svg');};
for(const id of ['width','height'])byId(id).oninput=()=>{
  sizingAxis=id;
  update();
};
byId('depth').oninput=update;
byId('reset-size').onclick=()=>{
  sizingAxis=null;
  update();
};
byId('top').onclick=()=>{yaw=0;pitch=0;zoom=1;draw();};
byId('iso').onclick=()=>{yaw=-.24;pitch=.68;zoom=1;draw();};
byId('export').onclick=()=>{
  if(!model)return;
  const data=new STLExporter().parse(new Mesh(model),{binary:true});
  const url=URL.createObjectURL(new Blob([data],{type:'model/stl'}));
  const link=document.createElement('a');
  link.href=url;link.download=name.replace(/\.svg$/i,'')+'.stl';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),2000);
};
let pointer;
canvas.onpointerdown=e=>{pointer=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);};
canvas.onpointermove=e=>{if(pointer){yaw+=(e.clientX-pointer[0])*.009;pitch=Math.max(-1.45,Math.min(1.45,pitch+(e.clientY-pointer[1])*.009));pointer=[e.clientX,e.clientY];draw();}};
canvas.onlostpointercapture=()=>{pointer=null;};
canvas.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.25,Math.min(8,zoom*Math.exp(-e.deltaY*.001)));draw();},{passive:false});
new ResizeObserver(draw).observe(canvas);
load(example,'primer.svg');
