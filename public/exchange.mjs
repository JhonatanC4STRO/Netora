import {unzipSync,zipSync,strFromU8,strToU8} from './zip.js'
import {simple,types} from './planning.mjs'
import {kinds,sizes,validate,tubeSizes} from './model.mjs'

const xml=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const list=(el,key)=>Array.from(el.getElementsByTagNameNS('*',key))
const field=(el,key)=>Array.from(el.children).find(c=>c.localName===key)?.textContent.trim()||''
const uid=()=>crypto.randomUUID()
const maxSize=8*1024*1024
const rgb=s=>/^#[0-9a-f]{6}$/i.test(s)
const infer=name=>[
 [/\b(nap|cto)\b/i,'NAP'],[/mufa|empalme|manga/i,'Manga'],[/cliente|\b(on[ut])\b/i,'ONU'],[/\bolt\b/i,'OLT'],[/\bodf\b/i,'ODF'],[/roseta/i,'Roseta'],[/c[aá]mara/i,'Camara']
].find(([pattern])=>pattern.test(name))?.[1]||'Poste'

export async function importFile(file){
 if(file.size>maxSize)throw Error('El archivo supera 8 MB.')
 let bytes=new Uint8Array(await file.arrayBuffer())
 let warning=''
 if(/\.kmz$/i.test(file.name)||bytes[0]===80&&bytes[1]===75){
 let total=0
 const files=unzipSync(bytes,{filter:f=>{
 if(!/\.kml$/i.test(f.name))return false
 total+=f.originalSize
 if(total>maxSize)throw Error('El KML descomprimido supera 8 MB.')
 return true
 }})
 const keys=Object.keys(files)
 if(!keys.length)throw Error('El KMZ no contiene un archivo KML.')
 const key=keys.find(k=>/^doc\.kml$/i.test(k))||keys[0]
 if(keys.length>1)warning='El KMZ tiene varios documentos. Solo se procesa '+key+'.'
 bytes=files[key]
 }
 const source=strFromU8(bytes)
 if(/<!DOCTYPE|<!ENTITY/i.test(source))throw Error('No se admiten entidades XML ni DTD.')
 const doc=new DOMParser().parseFromString(source,'application/xml')
 if(doc.documentElement.localName!=='kml'||list(doc,'parsererror').length)throw Error('El documento KML no es válido.')
 const net={nodes:[],cables:[],regions:[],splices:[]}
 const map=new Map(),byId=new Map(),lines=[]
 let skipped=0,generated=0,vertices=0,dropped=0
 for(const placemark of list(doc,'Placemark')){
 const data=Object.fromEntries(list(placemark,'Data').map(d=>[d.getAttribute('name'),field(d,'value')]))
 const shapes=Array.from(placemark.getElementsByTagName('*')).filter(g=>['Point','LineString','Polygon'].includes(g.localName))
 if(!shapes.length)skipped++
 for(const g of shapes){
 const shape=g.localName
 const name=(field(placemark,'name')||'Elemento '+(net.nodes.length+lines.length+net.regions.length+1)).slice(0,48)
 const raw=list(g,'coordinates')[0]?.textContent.trim()
 if(!raw||list(g,'innerBoundaryIs').length){skipped++;continue}
 const points=raw.split(/\s+/).map(s=>{
 const [lng,lat]=s.split(',')
 return [lat?Number(lat):NaN,lng?Number(lng):NaN]
 })
 vertices+=points.length
 if(vertices>60000||net.nodes.length+lines.length+net.regions.length>=2000)throw Error('Divide el archivo en lotes de hasta 2.000 elementos y 60.000 coordenadas.')
 if(points.some(([a,b])=>!Number.isFinite(a)||!Number.isFinite(b)||Math.abs(a)>85||Math.abs(b)>180)){skipped++;continue}
 const id=uid()
 if(shape==='Point'){
 const pos=points[0],n={id,name,pos,kind:kinds.includes(data.kind)?data.kind:infer(name)}
 net.nodes.push(n)
 if(data.id)byId.set(data.id,n)
 map.set(String(pos),map.has(String(pos))?null:n)
 }else if(shape==='Polygon'){
 if(String(points[0])===String(points.at(-1)))points.pop()
 if(points.length>300||!simple(points)){skipped++;continue}
 net.regions.push({id,name,points,color:rgb(data.color)?data.color:'#16866a'})
 }else{
 if(points.length<2||String(points[0])===String(points.at(-1))){skipped++;continue}
 lines.push({id,name,points,data})
 }
 }
 }
 function endpoint(pos,ref){
 const known=byId.get(ref)
 if(known&&String(known.pos)===String(pos))return known.id
 if(map.get(String(pos)))return map.get(String(pos)).id
 const n={id:uid(),name:'Extremo '+(++generated),kind:'Poste',pos}
 net.nodes.push(n)
 map.set(String(pos),n)
 return n.id
 }
 for(const {id,name,points,data} of lines){
 const count=Number(data.count||name.match(/(\d+)\s*(?:FO|fibras|hilos)\b/i)?.[1])
 const c={id,name,points,a:endpoint(points[0],data.a),b:endpoint(points.at(-1),data.b),count:sizes.includes(count)?count:12}
 if(tubeSizes(c.count).includes(Number(data.tube)))c.tube=Number(data.tube)
 if(rgb(data.color))c.color=data.color
 if(types.includes(data.product))c.product=data.product
 for(const k of ['maker','owner'])if(data[k])c[k]=data[k].slice(0,80)
 // Discard unusable numbers instead of rejecting the whole file.
 for(const k of ['slackA','slackB','price']){
 if(!data[k])continue
 const v=Number(data[k])
 const ok=k==='price'?Number.isFinite(v)&&v>=0&&v<=100000000:Number.isSafeInteger(v)&&v>=0&&v<=100000
 if(ok)c[k]=v
 else dropped++
 }
 net.cables.push(c)
 }
 if(dropped)warning=(warning?warning+' ':'')+dropped+' valores de reserva o precio no válidos se omitieron.'
 if(!net.nodes.length&&!net.regions.length)throw Error('No se encontraron puntos, líneas abiertas ni polígonos simples compatibles.')
 validate(net)
 return {net,skipped,generated,warning}
}
export function kml(net,kmz){
 const coords=points=>points.map(([a,b])=>b+','+a+',0').join(' ')
 function mark(x,geometry){
 const attrs=['id','kind','a','b','count','tube','price','product','maker','owner','slackA','slackB','color'].filter(k=>x[k]!=null).map(k=>'<Data name="'+k+'"><value>'+xml(x[k])+'</value></Data>').join('')
 const hex=(x.color||'#1763d5').slice(1).match(/../g).reverse().join('')
 return '<Placemark><name>'+xml(x.name)+'</name><Style><LineStyle><color>ff'+hex+'</color><width>4</width></LineStyle><PolyStyle><color>45'+hex+'</color></PolyStyle></Style><ExtendedData>'+attrs+'</ExtendedData>'+geometry+'</Placemark>'
 }
 const body=[...net.nodes.map(n=>mark(n,'<Point><coordinates>'+coords([n.pos])+'</coordinates></Point>')),...net.cables.map(c=>mark(c,'<LineString><tessellate>1</tessellate><coordinates>'+coords(c.points)+'</coordinates></LineString>')),...(net.regions||[]).map(r=>mark(r,'<Polygon><outerBoundaryIs><LinearRing><coordinates>'+coords([...r.points,r.points[0]])+'</coordinates></LinearRing></outerBoundaryIs></Polygon>'))].join('')
 const doc='<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Netora</name>'+body+'</Document></kml>'
 return kmz?zipSync({'doc.kml':strToU8(doc)}):doc
}
export function csv(rows){
 function cell(v){
 if(typeof v==='number')return String(v).replace('.',',')
 let s=String(v??'')
 if(/^[\s]*[=+@-]/.test(s))s="'"+s
 return '"'+s.replaceAll('"','""')+'"'
 }
 return '\ufeff'+rows.map(row=>row.map(cell).join(';')).join('\r\n')
}
