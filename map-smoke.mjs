import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
const browser=await chromium.launch({channel:'msedge'})
try{
const p=await browser.newPage({viewport:{width:1160,height:720}})
p.setDefaultTimeout(9000)
p.on('pageerror',console.error)
await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + '/app#pon',{waitUntil:'domcontentloaded'})
await p.click('#tree')
await p.click('[data-step="2"]')
for(const id of ['streets','sat']){
 await p.click('#'+id)
 await p.waitForFunction(()=>document.querySelector('.leaflet-overlay-pane svg').getBoundingClientRect().width>700)
 assert.equal(await p.locator('.route-line').count(),3)
 console.log(id,await p.locator('.route-line').first().boundingBox())
}
await p.waitForFunction(()=>[...document.querySelectorAll('img.leaflet-tile-loaded')].some(i=>i.src.includes('arcgisonline')&&i.naturalWidth>0))
await p.waitForFunction(()=>[...document.querySelectorAll('img.leaflet-tile')].every(i=>i.complete && i.naturalWidth && getComputedStyle(i).opacity==='1'),null,{timeout:20000})
console.log(await p.innerText('#tileError'))
if(process.env.MAP_PREVIEW)await p.screenshot({path:process.env.MAP_PREVIEW})
await p.reload({waitUntil:'domcontentloaded'})
await p.waitForSelector('#sat[aria-pressed=true]')
}finally{await browser.close()}

